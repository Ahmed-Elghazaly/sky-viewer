/**
 * Pass prediction: when a satellite will next rise above the horizon, how
 * high it will climb, and whether you will actually be able to see it.
 *
 * Strategy: scan forward in coarse steps to find intervals above the
 * horizon, then refine rise and set times by bisection and the peak by
 * golden-section search. A 30-second scan step cannot miss a low-orbit pass
 * that reaches the minimum altitude we care about (those last minutes).
 */
import type { GeodeticLocation } from '../vendor/sgp4';
import { sunAltitude } from './bodies';
import type { Observer } from './observer';
import { observeSatellite, observerToGeodetic, type SatelliteRecord } from './satellites';

export interface PassPoint {
  readonly time: Date;
  readonly az: number;
  readonly alt: number;
}

export interface Pass {
  readonly rise: PassPoint;
  readonly peak: PassPoint;
  readonly set: PassPoint;
  /** True if part of the pass is sunlit while the sky is dark: you can see it. */
  readonly visible: boolean;
  /** When the satellite is first visible to the eye during the pass (it may rise in shadow). */
  readonly visibleFrom: Date | null;
}

export interface PassSearchOptions {
  readonly hours?: number;
  readonly minPeakAltDeg?: number;
  readonly maxPasses?: number;
  readonly stepSeconds?: number;
}

function altitudeAt(record: SatelliteRecord, t: number, geo: GeodeticLocation): number {
  return observeSatellite(record, new Date(t), geo)?.alt ?? Number.NEGATIVE_INFINITY;
}

/** Finds the zero crossing of altitude between a (below) and b (above), or the reverse. */
function bisectHorizon(record: SatelliteRecord, a: number, b: number, geo: GeodeticLocation): number {
  let lo = a;
  let hi = b;
  const loAbove = altitudeAt(record, lo, geo) > 0;
  while (hi - lo > 500) {
    const mid = (lo + hi) / 2;
    if (altitudeAt(record, mid, geo) > 0 === loAbove) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function goldenMax(record: SatelliteRecord, a: number, b: number, geo: GeodeticLocation): number {
  const g = (Math.sqrt(5) - 1) / 2;
  let lo = a;
  let hi = b;
  let x1 = hi - g * (hi - lo);
  let x2 = lo + g * (hi - lo);
  let f1 = altitudeAt(record, x1, geo);
  let f2 = altitudeAt(record, x2, geo);
  while (hi - lo > 500) {
    if (f1 < f2) {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + g * (hi - lo);
      f2 = altitudeAt(record, x2, geo);
    } else {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - g * (hi - lo);
      f1 = altitudeAt(record, x1, geo);
    }
  }
  return (lo + hi) / 2;
}

function point(record: SatelliteRecord, t: number, geo: GeodeticLocation): PassPoint {
  const o = observeSatellite(record, new Date(t), geo);
  return { time: new Date(t), az: o?.az ?? 0, alt: o?.alt ?? 0 };
}

/** Samples the pass every 20 s to see whether, and from when, it is visible to the eye. */
function visibilityDuring(
  record: SatelliteRecord,
  rise: number,
  set: number,
  observer: Observer,
  geo: GeodeticLocation,
): Date | null {
  for (let t = rise; t <= set; t += 20_000) {
    const o = observeSatellite(record, new Date(t), geo);
    if (o && o.alt > 0 && o.shadow < 0.5 && sunAltitude(new Date(t), observer) <= -6) return new Date(t);
  }
  return null;
}

export function findPasses(
  record: SatelliteRecord,
  observer: Observer,
  start: Date,
  options: PassSearchOptions = {},
): Pass[] {
  const { hours = 24, minPeakAltDeg = 10, maxPasses = 5, stepSeconds = 30 } = options;
  const geo = observerToGeodetic(observer);
  const step = stepSeconds * 1000;
  const end = start.getTime() + hours * 3_600_000;
  const passes: Pass[] = [];

  let t = start.getTime();
  let prevAbove = altitudeAt(record, t, geo) > 0;
  // A pass already in progress counts from "now"; its rise is in the past.
  let riseT: number | null = prevAbove ? t : null;

  while (t < end && passes.length < maxPasses) {
    const next = t + step;
    const above = altitudeAt(record, next, geo) > 0;
    if (above && !prevAbove) riseT = bisectHorizon(record, t, next, geo);
    if (!above && prevAbove && riseT !== null) {
      const setT = bisectHorizon(record, t, next, geo);
      const peakT = goldenMax(record, riseT, setT, geo);
      const peak = point(record, peakT, geo);
      if (peak.alt >= minPeakAltDeg) {
        const visibleFrom = visibilityDuring(record, riseT, setT, observer, geo);
        passes.push({
          rise: point(record, riseT, geo),
          peak,
          set: point(record, setT, geo),
          visible: visibleFrom !== null,
          visibleFrom,
        });
      }
      riseT = null;
    }
    prevAbove = above;
    t = next;
  }
  return passes;
}

/**
 * Geostationary and other very high orbits barely move across the sky, so
 * "passes" are meaningless for them. Mean motion under ~1.5 rev/day.
 */
export function isHighOrbit(record: SatelliteRecord): boolean {
  const revsPerDay = (record.satrec.no * 1440) / (2 * Math.PI);
  return revsPerDay < 1.5;
}
