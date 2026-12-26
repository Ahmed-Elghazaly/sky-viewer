import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type RawCatalog, buildCatalog } from '../src/data/catalog';
import { angleBetween } from '../src/math/vec3';
import { equatorialToVector } from '../src/astro/coordinates';

const raw = JSON.parse(readFileSync(resolve('src/data/sky-catalog.json'), 'utf8')) as RawCatalog;
const catalog = buildCatalog(raw);

describe('bundled sky catalog', () => {
  it('holds the naked-eye stars, brightest first, with Sirius at the top', () => {
    expect(catalog.starCount).toBeGreaterThan(4500);
    expect(catalog.starNames.get(0)).toBe('Sirius');
    for (let i = 1; i < catalog.starCount; i++) {
      expect(catalog.starMagnitudes[i] ?? 0).toBeGreaterThanOrEqual(catalog.starMagnitudes[i - 1] ?? 0);
    }
  });

  it('stores unit vectors at the right place (Sirius at RA 101.29°, Dec −16.72°)', () => {
    const v = catalog.starVectors;
    const sirius: [number, number, number] = [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
    expect(Math.hypot(...sirius)).toBeCloseTo(1, 5);
    expect(angleBetween(sirius, equatorialToVector(101.287, -16.716))).toBeLessThan(0.001);
  });

  it('has all 88 constellations (Serpens is split in two) and their stick figures', () => {
    expect(catalog.constellations.length).toBe(89);
    expect(catalog.lineStrips.length).toBeGreaterThan(100);
  });

  it('samples the Milky Way along the galactic plane, not the galactic pole', () => {
    const galacticCentre = equatorialToVector(266.4, -28.9);
    const galacticPole = equatorialToVector(192.86, 27.13);
    const v = catalog.milkyWayVectors;
    let nearCentre = 0;
    let nearPole = 0;
    for (let i = 0; i < catalog.milkyWayLevels.length; i++) {
      const p: [number, number, number] = [v[i * 3] ?? 0, v[i * 3 + 1] ?? 0, v[i * 3 + 2] ?? 0];
      if (angleBetween(p, galacticCentre) < 0.1) nearCentre++;
      if (angleBetween(p, galacticPole) < 0.3) nearPole++;
    }
    expect(nearCentre).toBeGreaterThan(5);
    expect(nearPole).toBe(0);
  });
});
