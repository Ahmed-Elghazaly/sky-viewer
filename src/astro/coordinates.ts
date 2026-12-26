/**
 * Conversions between the coordinate systems the app uses.
 *
 * - Horizontal (azimuth / altitude): azimuth is measured from true north
 *   towards east, altitude upwards from the horizon. All in degrees.
 * - ENU unit vectors: x = East, y = North, z = Up. The renderer works with
 *   these because rotations and projections are plain matrix maths.
 * - J2000 equatorial (EQJ): the frame star catalogs are published in.
 */
import * as Astronomy from 'astronomy-engine';
import { DEG, RAD, type Mat3, type Vec3, wrap360 } from '../math/vec3';
import type { Observer } from './observer';

export interface Horizontal {
  /** Degrees clockwise from true north, [0, 360). */
  readonly az: number;
  /** Degrees above the horizon, [-90, 90]. */
  readonly alt: number;
}

export function horizontalToVector(az: number, alt: number): Vec3 {
  const a = az * DEG;
  const h = alt * DEG;
  const c = Math.cos(h);
  return [Math.sin(a) * c, Math.cos(a) * c, Math.sin(h)];
}

export function vectorToHorizontal(v: Readonly<Vec3>): Horizontal {
  const [x, y, z] = v;
  return {
    az: wrap360(Math.atan2(x, y) * RAD),
    alt: Math.atan2(z, Math.hypot(x, y)) * RAD,
  };
}

/** Unit vector for a right ascension / declination pair (both in degrees). */
export function equatorialToVector(raDeg: number, decDeg: number): Vec3 {
  const ra = raDeg * DEG;
  const dec = decDeg * DEG;
  const c = Math.cos(dec);
  return [Math.cos(ra) * c, Math.sin(ra) * c, Math.sin(dec)];
}

export function toAstronomyObserver(o: Observer): Astronomy.Observer {
  return new Astronomy.Observer(o.latitude, o.longitude, o.elevationM);
}

/**
 * Rotation that takes a J2000 equatorial unit vector to local ENU at the
 * given instant. It includes precession and nutation (via Astronomy Engine)
 * but not refraction, which depends on altitude and is applied afterwards.
 *
 * Applying one matrix to every star is far cheaper than converting 5,000
 * stars individually each frame.
 */
export function equatorialToEnuMatrix(date: Date, observer: Observer): Mat3 {
  // Astronomy Engine's horizontal frame is x = north, y = west, z = zenith,
  // and its matrices are stored column-major (rot[column][row]).
  const { rot } = Astronomy.Rotation_EQJ_HOR(date, toAstronomyObserver(observer));
  const r = (row: number, col: number): number => rot[col]?.[row] ?? 0;
  // ENU rows: East = -West, North = North, Up = Zenith.
  return [-r(1, 0), -r(1, 1), -r(1, 2), r(0, 0), r(0, 1), r(0, 2), r(2, 0), r(2, 1), r(2, 2)];
}

/**
 * Atmospheric refraction in degrees: how much higher an object appears than
 * its geometric altitude. Sæmundsson's formula, valid from about -1° upwards;
 * it lifts an object on the horizon by about 0.48° (the standard 29' plus
 * the formula's 1.02 scale for typical pressure and temperature).
 */
export function refractionDeg(trueAltDeg: number): number {
  if (trueAltDeg < -1.5) return 0;
  const h = Math.max(trueAltDeg, -1);
  return 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG) / 60;
}

/** Lifts a geometric ENU direction by atmospheric refraction, in place. */
export function applyRefraction(v: Vec3): Vec3 {
  const horiz = Math.hypot(v[0], v[1]);
  if (horiz < 1e-12) return v;
  const alt = Math.atan2(v[2], horiz) * RAD;
  const lifted = (alt + refractionDeg(alt)) * DEG;
  const norm = Math.hypot(horiz, v[2]);
  const c = Math.cos(lifted) * norm;
  v[0] = (v[0] / horiz) * c;
  v[1] = (v[1] / horiz) * c;
  v[2] = Math.sin(lifted) * norm;
  return v;
}

const COMPASS_POINTS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
];

/** "NE", "SSW", … for an azimuth in degrees. */
export function compassPoint(azDeg: number): string {
  return COMPASS_POINTS[Math.round(wrap360(azDeg) / 22.5) % 16] ?? 'N';
}
