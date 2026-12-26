# Architecture

This document explains how the app is put together: the modules, how data flows between them, and what the
frame loop does on each frame. It is written for someone reading the code for the first time.

## Guiding principles

1. **Pure science, separate from the page.** Everything under `src/astro/`, `src/math/` and most of
   `src/data/` is plain TypeScript with no DOM access. That is what makes it testable against independent
   references and reusable elsewhere (a Node script, a worker, another UI).
2. **One owner of state.** `App` holds the application state and decides _when_ things are recomputed.
   Other modules compute _what_, given explicit inputs.
3. **Explicit update rates.** Different quantities change at very different speeds. Each one is recomputed
   only as often as it needs to be (see [The frame loop](#the-frame-loop)).
4. **Degrade, never break.** Every external capability (sensors, GPS, network, storage, service workers, the
   camera) is optional, and its absence is explained to the user in a sentence.

## Module map

```mermaid
flowchart LR
  subgraph Inputs
    S[sensors/orientation.ts<br/>device orientation]
    L[sensors/location.ts<br/>GPS or city]
    T[data/tleSource.ts<br/>CelesTrak, cache, snapshot]
    C[data/catalog.ts<br/>stars, constellations, Milky Way]
  end
  subgraph Science
    CO[astro/coordinates.ts]
    B[astro/bodies.ts]
    SA[astro/satellites.ts]
    TR[astro/tracker.ts]
    P[astro/passes.ts]
    G[astro/geomag.ts]
  end
  subgraph Presentation
    CAM[render/camera.ts]
    R[render/SkyRenderer.ts]
    UI[ui/* list, details, panels]
  end
  A((app/App.ts))
  S --> A
  L --> A
  T --> A
  C --> A
  A --> CO & B & SA & TR & P & G
  G --> S
  A --> CAM --> R
  A --> UI
```

| Module                         | Responsibility                                                                   | Depends on         |
| ------------------------------ | -------------------------------------------------------------------------------- | ------------------ |
| `math/vec3.ts`, `math/quat.ts` | Vectors, 3×3 matrices, quaternions, angle wrapping                               | nothing            |
| `astro/coordinates.ts`         | Horizontal ⇄ ENU vectors, J2000 → local-sky matrix, refraction                   | Astronomy Engine   |
| `astro/bodies.ts`              | Sun, Moon and planets: position, magnitude, phase, size, rise and set; twilight  | Astronomy Engine   |
| `astro/satellites.ts`          | TLE checksums and parsing, SGP4, look angles, Earth's shadow, visibility classes | satellite.js       |
| `astro/tracker.ts`             | Cheap per-frame satellite directions by sampled interpolation                    | satellites         |
| `astro/passes.ts`              | Rise, peak and set search; visible-pass detection                                | satellites, bodies |
| `astro/geomag.ts`              | Magnetic declination (WMM2025)                                                   | geomagnetism       |
| `sensors/orientation.ts`       | Device orientation → screen-to-sky rotation, smoothing, permissions              | math               |
| `sensors/location.ts`          | GPS with timeouts, time-zone fallback                                            | data/cities        |
| `data/tleSource.ts`            | Source policy: fresh cache → live → stale cache → bundled snapshot               | satellites         |
| `data/catalog.ts`              | Streams the star catalog with progress, converts it to typed arrays              | coordinates        |
| `render/camera.ts`             | Perspective and stereographic projection, unprojection, ground region            | math               |
| `render/SkyRenderer.ts`        | Draws a frame, places labels, returns pickable objects                           | camera, colors     |
| `render/colors.ts`             | Star colours, twilight sky colours, night-vision palette                         | —                  |
| `app/App.ts`                   | State, frame loop, wiring                                                        | everything above   |
| `app/controls.ts`              | Pointer, wheel and keyboard gestures, momentum, camera flights                   | —                  |
| `ui/*`                         | List, detail card, panels, toasts, formatting                                    | DOM                |

## Coordinate frames

| Frame                      | Axes                                                             | Used for                        |
| -------------------------- | ---------------------------------------------------------------- | ------------------------------- |
| **J2000 equatorial (EQJ)** | x → vernal equinox, z → celestial north pole                     | Star catalog storage            |
| **Local ENU**              | x = East, y = North, z = Up                                      | Everything the renderer touches |
| **Horizontal**             | azimuth from true north through east, altitude above the horizon | What the user reads             |
| **Camera**                 | right, up, forward (unit vectors in ENU)                         | Projection to the screen        |
| **Device / screen**        | W3C device axes; screen axes after the screen rotation           | Orientation sensors             |
| **ECI / ECF**              | Earth-centred inertial / fixed (TEME as produced by SGP4)        | Satellite propagation           |

Conversions: EQJ → ENU is a single matrix from Astronomy Engine's `Rotation_EQJ_HOR`, reordered from its
north-west-zenith axes to east-north-up. ECI → ECF → look angles are satellite.js's transforms. Device → ENU
is described in [ORIENTATION.md](ORIENTATION.md).

## The frame loop

`App.frame` runs on every `requestAnimationFrame`. Each quantity is refreshed at its own rate:

| Rate                                  | What                                                                               | Why this rate                                                                              |
| ------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Every frame                           | Camera from sensors or controls; satellite directions (interpolated); drawing      | Anything that moves with your hand must be smooth                                          |
| ~2 Hz, or after 2 s of simulated time | EQJ → ENU matrix; Sun, Moon and planets                                            | The sky turns 0.004° per second; 0.5 s of staleness is invisible                           |
| ~1 Hz, or after a time jump           | Full satellite observations: visibility, height, range, list rows, headline        | Visibility changes over minutes; this is the expensive path (Earth's shadow per satellite) |
| 4 Hz                                  | DOM text: clock, headline, detail card values, the "pointing at" card              | Text changing faster than this is unreadable anyway                                        |
| Every 4 s of simulated time           | Path of the selected satellite (37 propagations, every 20 s from −4 to +8 minutes) | The path itself changes slowly                                                             |
| On demand                             | Pass predictions (cached per satellite and location)                               | Tens of milliseconds; deferred so the card opens instantly                                 |

With very large sets (Starlink), the 1 Hz observation pass is spread over several frames (600 satellites
per pass) and the tracker precomputes its next sample in chunks of 400 propagations per frame.

### Satellite interpolation, in more detail

`SatelliteTracker` keeps two samples, at `t₀ = ⌊t / Δ⌋·Δ` and `t₁ = t₀ + Δ` with Δ = 2 s of simulated time.
For any `t` in between it slerps each satellite's two unit vectors. Over two seconds a satellite's apparent
path is very nearly a great circle, so this is accurate to about 4 arcseconds (asserted in
`tests/satellites.test.ts`), while costing one SGP4 call per satellite per two seconds instead of per frame.
When time moves forward by one step the old upper sample becomes the new lower one; a sample for `t₁ + Δ`
is built a chunk at a time in the background so the next step needs no burst of work.

## Rendering pipeline

`SkyRenderer.render(frame)` draws back to front and returns the screen positions of everything that can be
tapped:

1. **Sky background:** a gradient between the horizon and zenith colours for the current Sun altitude,
   oriented along the true vertical on screen.
2. **Milky Way:** about 3,000 jittered samples drawn as soft sprites; they merge into a glow and fade with
   twilight.
3. **Altitude grid** (optional), **constellation lines**.
4. **Stars:** sorted by magnitude so the loop can stop at the current limiting magnitude, which depends on
   the sky brightness and the zoom. Sprites are pre-rendered per colour bucket, so each star is one
   `drawImage`.
5. **Sun, Moon and planets:** the Moon's lit part is a half-disc plus or minus a half-ellipse, rotated so the
   bright limb faces the Sun's direction projected on screen.
6. **Satellites:** coloured by visibility; stations get a ring; the selected one gets its path with minute
   ticks.
7. **Labels:** a greedy placer tries right, left and above each object and skips labels that would overlap,
   in priority order: selection, planets, satellites, bright stars, constellations.
8. **Ground and horizon:** the exact ground region (see [Design decisions](../README.md#design-decisions)),
   then the horizon line and compass points.
9. **Selection marker,** or an **edge arrow** pointing at an off-screen selection with the angle to turn.

Night vision is a colour mapping applied inside the renderer (`toNight`) and a CSS variable swap for the
interface, so nothing is filtered or blended at runtime, which keeps it fast on phones.

## State and persistence

- `Settings` (layers, night vision, Starlink, manual compass adjustment, chosen location) are stored in
  `localStorage` under a versioned key. Reads validate every field and fall back to defaults, because
  storage can be missing, full, or hold an old shape.
- Orbit data is cached per CelesTrak group with its download time (see [DATA.md](DATA.md)).
- When hosted somewhere that hot-reloads the page on update, the view and selection are handed over
  through the host's snapshot hook, if it exists, so a reload does not lose your place.

## Error handling

| Failure                                                            | What the user sees                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Motion permission refused, no sensors, or no readings within 1.8 s | Explore mode, with a sentence saying why                                 |
| GPS refused, unavailable or slow                                   | A city from the time zone, marked "≈", and a hint to change it           |
| CelesTrak unreachable                                              | Cached data, else the bundled snapshot, with its date in the list footer |
| Starlink requested without live data                               | The toggle turns itself off, with an explanation                         |
| Star catalog fails to load                                         | Planets and satellites still work; a message says so                     |
| Camera refused                                                     | The sky is drawn on its own                                              |

## Performance budget

- JavaScript: about 165 KB minified, 66 KB gzipped (Astronomy Engine is the largest part).
- Star catalog: 205 KB, 73 KB gzipped, streamed with a byte counter on the start screen.
- Per frame at 60 fps: one matrix for 5,000 stars, interpolation for every satellite, no allocation in the
  star loop, and canvas resolution capped at 2.5× device pixels.
