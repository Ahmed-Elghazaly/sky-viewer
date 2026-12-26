import { describe, expect, it } from 'vitest';
import { findPasses, isHighOrbit } from '../src/astro/passes';
import { observeSatellite, observerToGeodetic, toSatelliteRecord } from '../src/astro/satellites';
import { CAIRO, GOES16, ISS, NEAR_EPOCH } from './fixtures';

const iss = toSatelliteRecord(ISS);
if (!iss) throw new Error('fixture');
const geo = observerToGeodetic(CAIRO);

describe('pass prediction', () => {
  const passes = findPasses(iss, CAIRO, NEAR_EPOCH, { hours: 48, maxPasses: 20, minPeakAltDeg: 0 });

  it('finds several ISS passes over Cairo in two days', () => {
    // The ISS passes within view of a mid-latitude site 4–6 times a day.
    expect(passes.length).toBeGreaterThanOrEqual(6);
  });

  it('orders rise, peak and set, with realistic durations', () => {
    let last = 0;
    for (const p of passes) {
      expect(p.rise.time.getTime()).toBeGreaterThanOrEqual(last);
      expect(p.peak.time.getTime()).toBeGreaterThan(p.rise.time.getTime());
      expect(p.set.time.getTime()).toBeGreaterThan(p.peak.time.getTime());
      const minutes = (p.set.time.getTime() - p.rise.time.getTime()) / 60_000;
      expect(minutes).toBeLessThan(13);
      last = p.set.time.getTime();
    }
  });

  it('refines rise and set to the horizon and the peak to a maximum', () => {
    for (const p of passes) {
      expect(Math.abs(p.rise.alt)).toBeLessThan(0.3);
      expect(Math.abs(p.set.alt)).toBeLessThan(0.3);
      const before = observeSatellite(iss, new Date(p.peak.time.getTime() - 20_000), geo)?.alt ?? 0;
      const after = observeSatellite(iss, new Date(p.peak.time.getTime() + 20_000), geo)?.alt ?? 0;
      expect(p.peak.alt).toBeGreaterThanOrEqual(before);
      expect(p.peak.alt).toBeGreaterThanOrEqual(after);
    }
  });

  it('filters by minimum peak altitude and caps the count', () => {
    const high = findPasses(iss, CAIRO, NEAR_EPOCH, { hours: 48, minPeakAltDeg: 40 });
    expect(high.every((p) => p.peak.alt >= 40)).toBe(true);
    expect(findPasses(iss, CAIRO, NEAR_EPOCH, { hours: 48, maxPasses: 2, minPeakAltDeg: 0 })).toHaveLength(2);
  });

  it('marks visibility consistently with its first visible moment', () => {
    for (const p of passes) {
      expect(p.visible).toBe(p.visibleFrom !== null);
      if (p.visibleFrom) {
        expect(p.visibleFrom.getTime()).toBeGreaterThanOrEqual(p.rise.time.getTime());
        expect(p.visibleFrom.getTime()).toBeLessThanOrEqual(p.set.time.getTime());
      }
    }
  });

  it('recognises geostationary orbits', () => {
    const goes = toSatelliteRecord(GOES16);
    expect(goes && isHighOrbit(goes)).toBe(true);
    expect(isHighOrbit(iss)).toBe(false);
  });
});
