# Overhead — a live sky viewer for your phone

**[Open the live site](https://ahmed-elghazaly.github.io/sky-viewer/)**

Point your phone at the sky and see the International Space Station, satellites, planets, the Moon and
5,000 stars exactly where they are, right now. Tap anything for live facts and, for satellites, when it will
next pass over you and whether you will be able to see it with your own eyes.

It runs entirely in the browser: no app store, no account, no API keys, no server. Your location never
leaves your device.

| Explore by dragging                 | Point your phone (sensor mode)     | Live details and pass predictions  |
| ----------------------------------- | ---------------------------------- | ---------------------------------- |
| ![](docs/screenshots/2-explore.png) | ![](docs/screenshots/6-sensor.png) | ![](docs/screenshots/4-detail.png) |

| "Up now" list (the accessible view) | Night vision (red, keeps your eyes dark-adapted) |
| ----------------------------------- | ------------------------------------------------ |
| ![](docs/screenshots/3-list.png)    | ![](docs/screenshots/7-night.png)                |

_Screenshots are real renders of the production build in a headless phone-sized Chromium, with the orbit
snapshot bundled in this repository and simulated sensor readings for sensor mode._

---

## Contents

- [What it does](#what-it-does)
- [How it works, in one minute](#how-it-works-in-one-minute)
- [Quick start](#quick-start)
- [Trying it on your phone](#trying-it-on-your-phone)
- [Project scripts](#project-scripts)
- [Project layout](#project-layout)
- [Tech stack and why](#tech-stack-and-why)
- [Data sources](#data-sources)
- [Testing](#testing)
- [Design decisions](#design-decisions)
- [Accuracy and known limits](#accuracy-and-known-limits)
- [Deploying](#deploying)
- [Further reading](#further-reading)
- [Licence and credits](#licence-and-credits)

---

## What it does

**Two ways to look at the sky**

- **Sensor mode.** Hold the phone up: the view follows the phone using its gyroscope and compass. A reticle in
  the middle names whatever you point at ("point to identify"). If an object you selected is off screen, an
  arrow at the edge shows which way to turn and how many degrees. Optionally, the live camera feed can sit
  behind the sky overlay.
- **Explore mode.** Drag to look around (with momentum), pinch or scroll to zoom, arrow keys and `+`/`−` on a
  keyboard. This is also the automatic fallback whenever motion sensors are unavailable.

**What it shows**

- Satellites from CelesTrak: space stations, the brightest satellites, weather satellites, and optionally the
  whole Starlink constellation (thousands of objects, handled without dropping frames).
- For each satellite: whether it is **actually visible to the eye right now** (above the horizon, lit by the
  Sun, and the sky dark enough), or lit in a bright sky, or in Earth's shadow.
- The selected satellite's path across the sky, 4 minutes back and 8 minutes ahead, with minute ticks.
- **Pass predictions** for the next two days: rise, peak and set times and directions, and which passes you
  can see. The bottom bar headlines the next visible space-station pass ("ISS is visible 19:42 (in 37 min),
  up to 54° in the NW").
- The Sun, the Moon with its **real phase, bright limb turned towards the Sun**, and the planets, with
  magnitudes, distances and rise/set times.
- 5,044 stars to magnitude 6 with realistic colours, constellation figures and names, the Milky Way, an
  optional altitude grid, and a sky colour that follows the real twilight.
- **Time travel:** scrub from a day back to two days ahead, or fast-forward at up to an hour per second.

**Built for real use outdoors**

- Night-vision mode turns the whole interface and sky deep red.
- Works offline: it falls back to cached orbits, then to a snapshot bundled with the app.
- Location from GPS, or a city search, or coordinates; with neither, a sensible city is guessed from the
  device time zone and clearly marked "≈".
- The list view is a complete text alternative to the canvas for screen readers and keyboard users.

## How it works, in one minute

1. **Where are you?** GPS (or a chosen city) gives latitude and longitude.
2. **What time is it?** A simulation clock, normally real time, drives everything, so time travel is free.
3. **Where is everything?**
   - Satellites: two-line element sets (TLEs) are propagated with **SGP4**, the standard model used with
     NORAD element sets, then converted to azimuth and altitude for your location.
   - Planets, Sun, Moon: **Astronomy Engine** (VSOP87 and lunar theory), accurate to well under an arcminute.
   - Stars: a J2000 catalog rotated into your local horizon frame with one precession-and-nutation matrix per
     frame, plus atmospheric refraction.
4. **Which way is the phone pointing?** The W3C device-orientation angles become a rotation matrix,
   corrected for screen rotation and for **magnetic declination** (the World Magnetic Model WMM2025), because
   a compass points at magnetic north but the sky is laid out against true north.
5. **Draw it.** A virtual camera projects every direction onto the screen: a true perspective projection in
   sensor mode, so the overlay lines up with the real sky, and a stereographic projection in explore mode,
   which stays undistorted at wide angles.

The full story, with the maths, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
[docs/ORIENTATION.md](docs/ORIENTATION.md).

## Quick start

Requirements: Node.js 20.19 or newer (22 LTS recommended) and npm.

```bash
npm install
npm run dev        # http://localhost:5173
```

The dev server works on a laptop in explore mode. Desktop browsers have no motion sensors, so the app tells
you so and falls back to dragging.

## Trying it on your phone

Motion sensors and GPS only work on **secure (HTTPS) pages**, so a plain `http://192.168.x.x` address will not
do. Two easy options:

1. **Over your local network:**

   ```bash
   npm run dev:phone  # Vite dev server over self-signed HTTPS on your LAN
   ```

   Open the `https://192.168.x.x:5173` address it prints on your phone, accept the certificate warning, then
   tap **Point my phone at the sky**. On iPhone, Safari asks for permission to use motion and orientation:
   allow it.

2. **Deploy it** (free) and open the public HTTPS link. See [Deploying](#deploying).

For the best compass accuracy, move the phone in a figure-of-eight once to calibrate it, and stay away from
cars, laptops and steel railings. If the overlay is still a few degrees off, drag sideways in sensor mode to
turn "north" until the Moon or a bright star lines up; the adjustment is remembered.

## Project scripts

| Command                | What it does                                                                     |
| ---------------------- | -------------------------------------------------------------------------------- |
| `npm run dev`          | Dev server with hot reload                                                       |
| `npm run dev:phone`    | Dev server over HTTPS on your LAN, for testing sensors on a real phone           |
| `npm run build`        | Type-check and build the production site into `dist/`                            |
| `npm run preview`      | Serve the production build                                                       |
| `npm test`             | Unit tests (Vitest)                                                              |
| `npm run test:e2e`     | Browser tests (Playwright) against the production build                          |
| `npm run coverage`     | Unit tests with a coverage report                                                |
| `npm run check`        | Everything CI runs except the browser tests: types, lint, formatting, unit tests |
| `npm run lint`         | ESLint with type-aware `typescript-eslint` rules                                 |
| `npm run format`       | Prettier                                                                         |
| `npm run data:tle`     | Refresh the bundled offline orbit snapshot from CelesTrak                        |
| `npm run data:catalog` | Rebuild the star, constellation and Milky Way catalog from source data           |

## Project layout

```text
src/
  main.ts                 entry point: styles, app, optional service worker
  app/
    App.ts                orchestration: state, frame loop, wiring of every part below
    clock.ts              simulation clock (real time, scrubbing, fast-forward)
    controls.ts           touch / mouse / keyboard input, momentum, camera flights
    objects.ts            one "thing in the sky" model shared by list, search and details
    settings.ts           preferences persisted defensively in localStorage
  astro/                  pure astronomy, no DOM: fully unit-tested
    coordinates.ts        horizontal ⇄ ENU vectors, J2000 → local sky matrix, refraction
    bodies.ts             Sun, Moon, planets, twilight, rise/set
    satellites.ts         TLE parsing and checksums, SGP4, look angles, Earth's shadow, visibility
    tracker.ts            per-frame satellite positions by sampled interpolation
    passes.ts             pass prediction (scan, bisection, golden-section search)
    geomag.ts             magnetic declination from WMM2025
    observer.ts           the observer type
  sensors/
    orientation.ts        device orientation → screen-to-sky rotation, iOS compass, smoothing
    location.ts           GPS, time-zone guess, coordinate formatting
  render/
    camera.ts             perspective and stereographic projections, ground region
    SkyRenderer.ts        canvas drawing, label placement, picking, off-screen pointer
    colors.ts             star colours from B−V, twilight sky colours, night-vision palette
  data/
    tleSource.ts          live CelesTrak → cache → stale cache → bundled snapshot
    catalog.ts            star catalog loader (typed arrays, streamed with progress)
    cities.ts             small gazetteer for the time-zone fallback and city search
    sky-catalog.json      generated by scripts/build-sky-catalog.mjs
  ui/                     DOM components: list, detail card, panels, toasts, formatting
  vendor/sgp4.ts          imports only the pure-JS SGP4 parts of satellite.js (see the file)
public/data/tle-snapshot.json   offline orbit fallback
tests/                    unit tests (Vitest)
e2e/                      browser tests (Playwright)
scripts/                  data build scripts
docs/                     architecture, orientation maths, data sources, screenshots
```

## Tech stack and why

| Choice                                                                                   | Why                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **TypeScript (strict)** with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` | The maths is full of indices and units; the compiler catches the mistakes that are hardest to see on screen.                                                                                                   |
| **No UI framework**                                                                      | The heavy part is a canvas redrawn 60 times a second, which a framework would not help with. The DOM UI is small, so plain modules keep the bundle at about 66 KB gzipped and make every update path explicit. |
| **Canvas 2D**, not WebGL                                                                 | About 5,000 sprites per frame is comfortable for Canvas 2D on phones, it renders identically everywhere, and the code stays readable. The hot loops avoid allocation and rotate typed arrays with one matrix.  |
| **Vite**                                                                                 | Fast dev server, a tiny production build, and an HTTPS mode for testing sensors on a phone.                                                                                                                    |
| **satellite.js**                                                                         | A faithful JavaScript port of the reference SGP4 implementation (Vallado et al.).                                                                                                                              |
| **Astronomy Engine**                                                                     | Small, dependency-free and accurate to arcseconds; it also provides the precession/nutation matrices.                                                                                                          |
| **geomagnetism**                                                                         | Evaluates NOAA's World Magnetic Model, including WMM2025.                                                                                                                                                      |
| **Vitest + Playwright**                                                                  | Fast unit tests for the pure maths; real-browser tests for the app as a whole.                                                                                                                                 |
| **ESLint (typescript-eslint strict, type-checked) + Prettier**                           | Consistent, reviewed code with zero lint warnings.                                                                                                                                                             |

## Data sources

All free, none needs an API key. Details, refresh rules and licences are in [docs/DATA.md](docs/DATA.md).

| Data                             | Source                                                                                                                         | Notes                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Satellite orbits                 | [CelesTrak](https://celestrak.org) general-perturbations data, TLE format                                                      | Downloaded live in the browser and cached for 2 hours, as CelesTrak asks. |
| Offline orbit snapshot           | Bundled `public/data/tle-snapshot.json`                                                                                        | Used only when live data and the cache are both unavailable.              |
| Stars, constellations, Milky Way | [d3-celestial](https://github.com/ofrohn/d3-celestial) data files (XHIP Hipparcos compilation, IAU, Milky Way Outline Catalog) | Converted at build time to a compact catalog.                             |
| Sun, Moon, planets               | [Astronomy Engine](https://github.com/cosinekitty/astronomy)                                                                   | Computed on the device.                                                   |
| Magnetic declination             | NOAA World Magnetic Model 2025 via [geomagnetism](https://github.com/naturalatlas/geomagnetism)                                | Computed on the device.                                                   |

## Testing

```bash
npm test             # 94 unit tests, about a second
npm run test:e2e     # 5 browser tests on a Pixel-sized Chromium
```

The unit tests check the science against independent references rather than against the code itself, for
example:

- the local-sky rotation agrees with Astronomy Engine's own precession and horizon functions to 0.01° (Sirius
  from Cairo);
- the Sun stands 83.4° high at Cairo's solar noon on the June solstice (90° − latitude + 23.44°);
- the ISS orbits at about 420 km at 7.66 km/s, and a geostationary satellite barely moves in an hour;
- every predicted pass rises and sets at 0° and peaks at a true maximum;
- device orientation maps to the right compass direction for flat, upright, tilted-back, landscape and
  gimbal-lock poses, and the iOS compass offset is learned correctly across the 0°/360° seam;
- both projections round-trip through `unproject`, and the analytic ground region matches pixel-by-pixel
  sampling;
- the orbit-data loader follows the cache → live → stale → snapshot policy, survives storage that throws,
  and never refetches within CelesTrak's two-hour window.

The Playwright suite loads the real build with CelesTrak blocked, so it exercises the offline path, then
searches for the ISS, opens its details and passes, drags and zooms, feeds simulated orientation events into
sensor mode, checks the fallback when sensors give no data, and switches on night vision. It fails on any
uncaught page error. If you already have Chromium installed, set `CHROMIUM_PATH` to use it instead of
Playwright's download.

Continuous integration (`.github/workflows/ci.yml`) runs types, lint, formatting, unit tests with coverage,
the production build and the browser tests on every push and pull request.

## Design decisions

- **One rotation matrix for all stars.** Converting 5,000 stars from right ascension and declination each
  frame would be wasteful. Instead the J2000-to-local matrix (precession, nutation and Earth's rotation) is
  computed twice a second and applied to unit vectors stored in `Float32Array`s.
- **Satellites are propagated at sample points and interpolated.** SGP4 is accurate but not free. Each
  satellite is propagated every 2 simulated seconds and slerped in between; the error stays under 4
  arcseconds (tested). The next sample is precomputed in small chunks across frames, so even thousands of
  Starlink satellites never cause a frame-time spike.
- **Two projections.** Perspective in sensor mode matches what a phone camera sees, so overlay and sky align;
  stereographic in explore mode keeps shapes undistorted up to a 150° field of view.
- **The ground is solved analytically.** The horizon is a great circle through the observer, so it is a straight
  line under perspective and a circle under stereographic projection. The ground is filled as that exact
  half-plane or disc, with no polygon clipping.
- **Quaternion smoothing.** Raw orientation readings are jittery, and alpha/beta/gamma misbehave near gimbal
  lock, which is exactly when the phone is held upright. Smoothing happens on quaternions with a time constant,
  so it is frame-rate independent, and it speeds up during fast turns so the view never lags the hand.
- **"Visible" means visible.** A satellite is only marked visible if it is above the horizon, sunlit (seen from
  the satellite, less than half of the Sun's disc is hidden behind Earth, using the real umbra and penumbra
  geometry), and the Sun is at least 6° below your horizon, the end of civil twilight.
- **Graceful degradation everywhere.** No sensors leads to drag mode. No GPS leads to a time-zone city. No
  network leads to the cache, then the snapshot. No storage means the app still works. Each fallback is
  explained to the user in a sentence, never silently.
- **Safe by construction.** Every piece of external text (satellite names, star names) reaches the page through
  `textContent`, never `innerHTML`.

## Accuracy and known limits

- **Your phone's compass is the weakest link.** Phone magnetometers are typically good to a few degrees, much
  worse near metal or after a fall. The app corrects for magnetic declination and offers a manual drag
  adjustment, but cannot fix a badly calibrated sensor.
- **Satellite positions depend on fresh orbit data.** Element sets a day or two old are good to a small
  fraction of a degree for most satellites; low, fast-decaying orbits drift faster. The detail card shows the
  data's age, and the list footer says where the data came from.
- **Field of view in camera mode is approximate.** Phones do not report their camera's field of view, so the
  overlay on the live camera feed uses a typical value; pinch to fine-tune it.
- **Planet and star accuracy is far beyond what is needed** (arcseconds to arcminutes); the screen and the
  compass limit what you see.
- **Browser support.** Sensor mode needs a phone browser with device orientation (Safari on iOS, Chrome on
  Android, Firefox on Android). Everything else works in any current browser.

## Deploying

The build is a static site with relative paths, so it can be hosted anywhere that serves HTTPS.

**GitHub Pages:** push the repository, and the included
workflow `.github/workflows/pages.yml` builds on every push to `main` and publishes to the `gh-pages` branch, which GitHub Pages serves.

**Anything else** (Netlify, Cloudflare Pages, Vercel, a plain web server): run `npm run build` and upload the
`dist/` folder.

Before a demo, run `npm run data:tle` to refresh the bundled snapshot, so the app looks right even where live
data is blocked.

## Further reading

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): modules, data flow, the frame loop and its update rates.
- [docs/ORIENTATION.md](docs/ORIENTATION.md): from `alpha`, `beta`, `gamma` to a camera in the sky, step by
  step.
- [docs/DATA.md](docs/DATA.md): data sources, formats, refresh rules and licences.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): licences of bundled libraries and data.

## Licence and credits

Code: MIT, see [LICENSE](LICENSE). Bundled libraries and data keep their own licences, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Orbital data courtesy of CelesTrak (Dr T.S. Kelso).
