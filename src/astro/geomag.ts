/**
 * Magnetic declination: the angle between magnetic north (what a phone's
 * compass measures) and true north (what the sky is laid out against).
 *
 * In much of the world it is a few degrees, but it reaches 10–20° in places
 * such as north-eastern Canada, so ignoring it would put every object on
 * screen visibly off. We evaluate NOAA's World Magnetic Model (WMM2025) via
 * the `geomagnetism` package.
 */
import geomagnetism from 'geomagnetism';

type Model = ReturnType<typeof geomagnetism.model>;

let cached: { day: number; model: Model } | null = null;

function modelFor(date: Date): Model {
  // The secular variation is tiny over a day; rebuilding the model once a
  // day keeps this essentially free.
  const day = Math.floor(date.getTime() / 86_400_000);
  if (cached?.day !== day) cached = { day, model: geomagnetism.model(date) };
  return cached.model;
}

/**
 * Declination in degrees, east positive (magnetic north lies east of true
 * north). Returns 0 if the model cannot be evaluated, which is the safest
 * fallback: the compass is then used uncorrected.
 */
export function magneticDeclination(latitude: number, longitude: number, date: Date = new Date()): number {
  try {
    const value = modelFor(date).point([latitude, longitude]).decl;
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}
