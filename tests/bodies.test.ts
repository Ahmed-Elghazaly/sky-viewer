import { describe, expect, it } from 'vitest';
import { computeBodies, moonPhaseName, nextRiseSet, skyPhase, sunAltitude } from '../src/astro/bodies';
import { CAIRO } from './fixtures';

describe('solar system bodies', () => {
  it('puts the Sun near 83.4° at Cairo on the June solstice at local noon', () => {
    // Solar noon in Cairo is about 09:57 UTC; max altitude = 90 − 30.04 + 23.44.
    const alt = sunAltitude(new Date('2026-06-21T09:57:00Z'), CAIRO);
    expect(alt).toBeGreaterThan(83);
    expect(alt).toBeLessThan(83.6);
  });

  it('puts the Sun below the horizon at local midnight', () => {
    expect(sunAltitude(new Date('2026-12-19T22:00:00Z'), CAIRO)).toBeLessThan(-30);
  });

  it('returns all nine bodies with sensible magnitudes and sizes', () => {
    const bodies = computeBodies(new Date('2026-12-19T18:00:00Z'), CAIRO);
    expect(bodies.map((b) => b.id)).toEqual([
      'Sun',
      'Moon',
      'Mercury',
      'Venus',
      'Mars',
      'Jupiter',
      'Saturn',
      'Uranus',
      'Neptune',
    ]);
    const sun = bodies.find((b) => b.id === 'Sun');
    const moon = bodies.find((b) => b.id === 'Moon');
    expect(sun?.magnitude).toBeLessThan(-26);
    expect(sun?.diameterDeg).toBeGreaterThan(0.52);
    expect(sun?.diameterDeg).toBeLessThan(0.55);
    expect(moon?.diameterDeg).toBeGreaterThan(0.48);
    expect(moon?.diameterDeg).toBeLessThan(0.58);
    for (const b of bodies) {
      expect(b.phaseFraction).toBeGreaterThanOrEqual(0);
      expect(b.phaseFraction).toBeLessThanOrEqual(1);
    }
  });

  it('finds the next sunrise and sunset within a day', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    const { rise, set } = nextRiseSet('Sun', now, CAIRO);
    expect(set && set > now && set.getTime() - now.getTime() < 86_400_000).toBe(true);
    expect(rise && rise > now && rise.getTime() - now.getTime() < 86_400_000).toBe(true);
  });

  it('classifies twilight', () => {
    expect(skyPhase(10)).toBe('day');
    expect(skyPhase(-3)).toBe('civil');
    expect(skyPhase(-9)).toBe('nautical');
    expect(skyPhase(-15)).toBe('astronomical');
    expect(skyPhase(-30)).toBe('night');
  });

  it('names moon phases', () => {
    expect(moonPhaseName(0)).toBe('New Moon');
    expect(moonPhaseName(90)).toBe('First quarter');
    expect(moonPhaseName(180)).toBe('Full Moon');
    expect(moonPhaseName(350)).toBe('New Moon');
  });
});
