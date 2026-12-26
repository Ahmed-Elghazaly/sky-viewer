/**
 * Colour science for the sky: star colours from their B–V index, the sky's
 * gradient from the Sun's altitude, and a red-only "night vision" palette.
 */
import { clamp } from '../math/vec3';

export type RGB = readonly [number, number, number];

/**
 * Approximate star colour from the B–V colour index, via the Ballesteros
 * (2012) formula for black-body temperature and a Planckian-locus fit.
 * Saturation is then reduced, because to the eye stars look much paler than
 * their true colour.
 */
export function bvToRgb(bv: number): RGB {
  const b = clamp(bv, -0.4, 2.0);
  const t = 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62));
  let r: number;
  let g: number;
  let bl: number;
  // Tanner Helland's piecewise black-body approximation (t in kelvin / 100).
  const k = t / 100;
  if (k <= 66) {
    r = 255;
    g = 99.47 * Math.log(k) - 161.12;
    bl = k <= 19 ? 0 : 138.52 * Math.log(k - 10) - 305.04;
  } else {
    r = 329.7 * (k - 60) ** -0.1332;
    g = 288.12 * (k - 60) ** -0.0755;
    bl = 255;
  }
  const pale = (c: number): number => clamp(Math.round(c * 0.55 + 255 * 0.45), 0, 255);
  return [pale(r), pale(g), pale(bl)];
}

interface SkyStop {
  readonly sunAlt: number;
  readonly zenith: RGB;
  readonly horizon: RGB;
}

/** Sky colours at key Sun altitudes; interpolated in between. */
const SKY_STOPS: readonly SkyStop[] = [
  { sunAlt: -18, zenith: [4, 7, 20], horizon: [12, 18, 42] },
  { sunAlt: -12, zenith: [6, 11, 32], horizon: [22, 30, 66] },
  { sunAlt: -6, zenith: [12, 22, 60], horizon: [70, 62, 104] },
  { sunAlt: -2, zenith: [28, 48, 104], horizon: [214, 124, 96] },
  { sunAlt: 3, zenith: [52, 100, 170], horizon: [240, 186, 140] },
  { sunAlt: 15, zenith: [48, 112, 204], horizon: [168, 204, 238] },
  { sunAlt: 45, zenith: [38, 104, 206], horizon: [150, 196, 240] },
];

const mix = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

export function skyColors(sunAltDeg: number): { zenith: RGB; horizon: RGB } {
  const first = SKY_STOPS[0];
  const last = SKY_STOPS[SKY_STOPS.length - 1];
  if (!first || !last) throw new Error('sky stops missing');
  if (sunAltDeg <= first.sunAlt) return { zenith: first.zenith, horizon: first.horizon };
  if (sunAltDeg >= last.sunAlt) return { zenith: last.zenith, horizon: last.horizon };
  for (let i = 1; i < SKY_STOPS.length; i++) {
    const hi = SKY_STOPS[i];
    const lo = SKY_STOPS[i - 1];
    if (hi && lo && sunAltDeg <= hi.sunAlt) {
      const t = (sunAltDeg - lo.sunAlt) / (hi.sunAlt - lo.sunAlt);
      return { zenith: mix(lo.zenith, hi.zenith, t), horizon: mix(lo.horizon, hi.horizon, t) };
    }
  }
  return { zenith: last.zenith, horizon: last.horizon };
}

/**
 * How much the sky's brightness washes out faint objects: 0 at full night,
 * 1 in daylight. Used to fade stars and the Milky Way realistically.
 */
export function skyBrightness(sunAltDeg: number): number {
  return clamp((sunAltDeg + 15) / 17, 0, 1);
}

/** Faintest magnitude worth drawing for a sky brightness and field of view. */
export function limitingMagnitude(brightness: number, fovDeg: number): number {
  const dark = 5.2 - brightness * 4.2; // ~5.2 in a dark sky, ~1 in daylight
  const zoomBoost = clamp(Math.log2(90 / fovDeg) * 0.8, 0, 1.6); // zooming in reveals fainter stars
  return Math.min(6.0, dark + zoomBoost);
}

/**
 * Night-vision mapping: luminance only, rendered in deep red, which the
 * eye's rod cells are almost blind to, so dark adaptation is preserved.
 */
export function toNight(c: RGB): RGB {
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return [Math.round(Math.min(255, lum * 1.1)), Math.round(lum * 0.08), Math.round(lum * 0.05)];
}

export const rgba = (c: RGB, a = 1): string => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
