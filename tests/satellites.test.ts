import { describe, expect, it } from 'vitest';
import { horizontalToVector } from '../src/astro/coordinates';
import {
  classifyVisibility,
  elementAgeDays,
  guessCategory,
  isValidTleLine,
  observeSatellite,
  observerToGeodetic,
  parseTleText,
  satelliteDirection,
  tleChecksum,
  toSatelliteRecord,
} from '../src/astro/satellites';
import { SatelliteTracker } from '../src/astro/tracker';
import { angleBetween } from '../src/math/vec3';
import { CAIRO, GOES16, HST, ISS, NEAR_EPOCH, snapshot } from './fixtures';

const record = (e: typeof ISS) => {
  const r = toSatelliteRecord(e);
  if (!r) throw new Error('bad fixture');
  return r;
};

describe('TLE parsing', () => {
  it('validates checksums', () => {
    expect(tleChecksum(HST.line1)).toBe(Number(HST.line1[68]));
    expect(isValidTleLine(HST.line1, 1)).toBe(true);
    expect(isValidTleLine(HST.line2, 1)).toBe(false); // wrong line number
    const corrupted = HST.line1.slice(0, 20) + '9' + HST.line1.slice(21);
    expect(isValidTleLine(corrupted, 1)).toBe(false);
  });

  it('parses three-line text, skipping garbage and "0 " name prefixes', () => {
    const text = ['junk line', `0 ${HST.name}`, HST.line1, HST.line2, 'ISS', ISS.line1, 'truncated'].join(
      '\n',
    );
    const entries = parseTleText(text);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.name).toBe('HST');
  });

  it('accepts every element set in the bundled snapshot', () => {
    for (const e of snapshot.satellites) {
      expect(isValidTleLine(e.line1, 1) && isValidTleLine(e.line2, 2)).toBe(true);
      expect(toSatelliteRecord(e)).not.toBeNull();
    }
  });

  it('reads the catalog number and epoch', () => {
    const r = record(HST);
    expect(r.noradId).toBe(20580);
    // Epoch 26352.07767543 → 18 Dec 2026, 01:51:51 UTC
    expect(r.epoch.toISOString().slice(0, 19)).toBe('2026-12-18T01:51:51');
    expect(elementAgeDays(r, new Date('2026-12-20T01:51:51Z'))).toBeCloseTo(2, 3);
  });

  it('guesses categories from names', () => {
    expect(guessCategory('ISS (ZARYA)', 25544)).toBe('station');
    expect(guessCategory('STARLINK-1008', 44714)).toBe('starlink');
    expect(guessCategory('NOAA 19', 33591)).toBe('weather');
    expect(guessCategory('HST', 20580)).toBe('science');
    expect(guessCategory('COSMOS 2251 DEB', 34000)).toBe('other');
  });
});

describe('observations', () => {
  const geo = observerToGeodetic(CAIRO);

  it('puts the ISS in a ~420 km orbit moving at ~7.66 km/s', () => {
    const o = observeSatellite(record(ISS), NEAR_EPOCH, geo);
    expect(o).not.toBeNull();
    expect(o?.heightKm).toBeGreaterThan(370);
    expect(o?.heightKm).toBeLessThan(450);
    expect(o?.speedKmS).toBeGreaterThan(7.5);
    expect(o?.speedKmS).toBeLessThan(7.8);
    // Inclination 51.6° bounds the ground track's latitude.
    expect(Math.abs(o?.latitude ?? 99)).toBeLessThanOrEqual(51.7);
  });

  it('keeps a geostationary satellite almost fixed in the sky', () => {
    const r = record(GOES16);
    const a = observeSatellite(r, NEAR_EPOCH, geo);
    const b = observeSatellite(r, new Date(NEAR_EPOCH.getTime() + 3_600_000), geo);
    expect(a?.heightKm).toBeGreaterThan(35_000);
    expect(angleBetween(a?.direction ?? [0, 0, 1], b?.direction ?? [0, 0, -1])).toBeLessThan(0.02);
  });

  it('direction vector matches azimuth/altitude', () => {
    const o = observeSatellite(record(HST), NEAR_EPOCH, geo);
    if (!o) throw new Error('no observation');
    expect(angleBetween(o.direction, horizontalToVector(o.az, o.alt))).toBeLessThan(1e-9);
    expect(
      angleBetween(satelliteDirection(record(HST), NEAR_EPOCH, geo) ?? [0, 0, 0], o.direction),
    ).toBeLessThan(1e-9);
  });

  it('classifies visibility from shadow, altitude and twilight', () => {
    expect(classifyVisibility({ alt: 30, shadow: 0 }, -10)).toBe('visible');
    expect(classifyVisibility({ alt: 30, shadow: 0 }, 5)).toBe('sunlit');
    expect(classifyVisibility({ alt: 30, shadow: 1 }, -10)).toBe('eclipsed');
    expect(classifyVisibility({ alt: -3, shadow: 0 }, -10)).toBe('below');
  });

  it('finds satellites in shadow some of the time and lit some of the time', () => {
    const r = record(ISS);
    const shadows = Array.from({ length: 93 }, (_, i) => {
      return observeSatellite(r, new Date(NEAR_EPOCH.getTime() + i * 60_000), geo)?.shadow ?? -1;
    });
    expect(shadows.some((s) => s > 0.99)).toBe(true);
    expect(shadows.some((s) => s < 0.01)).toBe(true);
  });
});

describe('SatelliteTracker', () => {
  const geo = observerToGeodetic(CAIRO);
  const records = snapshot.satellites.map((e) => toSatelliteRecord(e)).filter((r) => r !== null);

  it('interpolates to within a few arcseconds of a direct propagation', () => {
    const tracker = new SatelliteTracker(records, geo, 2, 5);
    const base = NEAR_EPOCH.getTime() + 1234;
    for (const offset of [0, 700, 1900, 2600, 5100]) {
      const t = base + offset;
      const dirs = tracker.directionsAt(t);
      records.forEach((r, i) => {
        const exact = satelliteDirection(r, new Date(t), geo);
        const got = dirs[i];
        if (!exact || !got) return;
        expect(angleBetween(exact, got)).toBeLessThan(2e-5); // ~4 arcseconds
      });
    }
  });

  it('copes with time jumps backwards', () => {
    const tracker = new SatelliteTracker(records, geo);
    tracker.directionsAt(NEAR_EPOCH.getTime() + 60_000);
    const back = tracker.directionsAt(NEAR_EPOCH.getTime());
    const exact = satelliteDirection(records[0] ?? record(ISS), NEAR_EPOCH, geo);
    expect(angleBetween(back[0] ?? [0, 0, 0], exact ?? [1, 0, 0])).toBeLessThan(1e-9);
  });
});
