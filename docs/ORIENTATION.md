# From phone orientation to a camera in the sky

This is the maths behind sensor mode, implemented in `src/sensors/orientation.ts` and
`src/render/camera.ts` and tested in `tests/orientation.test.ts` and `tests/orientationSensor.test.ts`.

## 1. What the browser gives us

The [W3C Device Orientation](https://www.w3.org/TR/orientation-event/) event reports three angles in degrees:

| Angle   | Rotation about                               | Range      | Meaning when the phone lies flat, screen up |
| ------- | -------------------------------------------- | ---------- | ------------------------------------------- |
| `alpha` | the device's z axis (out of the screen)      | 0 … 360    | compass-like heading, counter-clockwise     |
| `beta`  | the device's x axis (towards the right edge) | −180 … 180 | tilt forwards and backwards                 |
| `gamma` | the device's y axis (towards the top edge)   | −90 … 90   | tilt left and right                         |

Device axes: **x** points to the right edge, **y** to the top edge, **z** out of the screen towards your face.

The spec defines the angles as intrinsic Z-X′-Y″ rotations, so the rotation that takes device coordinates to
Earth coordinates is

```text
R = Rz(α) · Rx(β) · Ry(γ)
```

where Earth's frame is East-North-Up when `alpha` is _absolute_. (`deviceRotationMatrix`.)

**Sanity checks** (all in the tests):

- Flat on a table, α = β = γ = 0: the back camera (−z) points straight down.
- Upright, facing north, β = 90°: the back camera points at the northern horizon and the top of the screen
  points at the zenith.
- α = 90°: facing west, because alpha grows counter-clockwise seen from above.
- β = 135°: tilted back, looking 45° up into the sky.

## 2. Absolute versus relative headings

- **Chrome on Android** fires `deviceorientationabsolute`, whose alpha is referenced to magnetic north. We
  prefer it whenever it exists.
- **Firefox** fires `deviceorientation` with `absolute: true`.
- **Safari on iOS** fires `deviceorientation` with an arbitrary alpha reference, but adds
  `webkitCompassHeading` (degrees clockwise from magnetic north) and `webkitCompassAccuracy`. iOS 13+ also
  requires `DeviceOrientationEvent.requestPermission()`, called from a tap.

For iOS we learn the offset between the two:

```text
offset = 360° − compassHeading − alpha          (compassAlphaOffset)
alphaAbsolute = alpha + offset
```

The heading is clockwise and alpha counter-clockwise, hence `360° − heading`. The offset is averaged on the
unit circle (`CircularAverage`), so 359° and 1° average to 0° rather than 180°. The result keeps the gyroscope's
smooth alpha and takes only the slow, absolute reference from the noisier compass.

## 3. Screen rotation

In landscape the screen's axes are the device axes turned about z by the screen angle θ (from
`screen.orientation.angle`, or the legacy `window.orientation` on older iOS):

```text
R_screen = R · Rz(−θ)
```

The view direction does not change, only which way is "up" on the screen (tested).

## 4. True north

A compass measures magnetic north; the sky is laid out against true north. The difference, the **magnetic
declination** δ, is a few degrees in Cairo, but over 15° in parts of Canada. We evaluate the World Magnetic
Model WMM2025 for the observer's position and date and rotate the frame about Up:

```text
R_true = Rz(−(δ + manual)) · R_screen
```

`manual` is the user's own fine adjustment from a sideways drag in sensor mode, remembered between visits.

## 5. Smoothing without lag

Raw readings jitter, and near β = 90° (phone upright, exactly how you hold it to look at the horizon) the
Euler angles approach gimbal lock: alpha and gamma swing wildly while their _combined_ rotation stays well
behaved. So we never smooth the angles. Each reading becomes a rotation matrix, then a quaternion, and the
displayed orientation follows it with spherical interpolation:

```text
q ← slerp(q, q_target, 1 − e^(−Δt / τ)),   τ = 70 ms (23 ms during fast turns)
```

Using elapsed time makes the filter independent of the frame rate, and the shorter time constant during fast
turns keeps the view locked to the hand.

## 6. The camera

The screen-to-sky matrix's columns are the screen's right, up and out-of-screen directions in ENU. The back
camera looks out of the back of the phone, so

```text
right   = column 0
up      = column 1
forward = −column 2
```

A direction `v` in ENU has camera coordinates `(r·v, u·v, f·v)`, projected with focal length `F`:

| Projection             | Screen offset           | Used in                                                     |
| ---------------------- | ----------------------- | ----------------------------------------------------------- |
| Perspective (gnomonic) | `F · (x/z, y/z)`        | Sensor mode: matches a real camera, so the overlay lines up |
| Stereographic          | `2F · (x, y) / (1 + z)` | Explore mode: undistorted shapes up to a 150° field of view |

`F` is chosen so the requested field of view spans the shorter side of the screen. Both projections map one
radian at the centre of the view to `F` pixels.

## 7. Where is the ground?

The horizon is a great circle whose plane contains the observer. With `n` the zenith in camera coordinates
and `d` the ray through a pixel, the pixel shows ground exactly when `n · d < 0`:

- **Perspective:** `d ∝ ((x − w/2)/F, −(y − h/2)/F, 1)`, so `n · d < 0` is linear in the pixel
  coordinates: the ground is a half-plane, and the horizon a straight line.
- **Stereographic:** inverting the projection turns `n · d < 0` into the inside or outside of a circle with
  centre `(n_x, n_y)/n_z · 2F` from the screen centre and radius `2F·√(n_x² + n_y² + n_z²)/|n_z|`, which
  is the inside when looking below the horizon and the outside when looking above it.

`Camera.groundRegion()` returns that half-plane or circle, and the tests compare it pixel by pixel with
`unproject`.

## 8. What cannot be fixed in software

Phone magnetometers are affected by nearby metal, magnets in cases, cars and buildings, and by poor
calibration. Expect a few degrees of error on a good day. The app shows iOS's own accuracy estimate where
available and offers the manual adjustment for the rest.
