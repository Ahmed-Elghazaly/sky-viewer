import { describe, expect, it } from 'vitest';
import { magneticDeclination } from '../src/astro/geomag';
import { SimClock } from '../src/app/clock';
import { dragView, interpolateView } from '../src/app/controls';
import { matchesQuery, sortForList, type SkyObject } from '../src/app/objects';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../src/app/settings';
import { CITIES, DEFAULT_CITY, cityForTimeZone, searchCities } from '../src/data/cities';
import { bvToRgb, limitingMagnitude, skyBrightness, skyColors, toNight } from '../src/render/colors';
import { prettySatName } from '../src/render/SkyRenderer';
import { formatCoordinates } from '../src/sensors/location';
import { formatAge, formatCountdown, formatDirection, formatKm } from '../src/ui/format';

describe('SimClock', () => {
  it('follows real time, scrubs, and changes speed without jumping', () => {
    let real = 1_000_000;
    const clock = new SimClock(() => real);
    expect(clock.isLive).toBe(true);
    real += 500;
    expect(clock.now()).toBe(1_000_500);
    clock.setRate(60);
    real += 1000;
    expect(clock.now()).toBe(1_000_500 + 60_000);
    expect(clock.isLive).toBe(false);
    clock.goLive();
    expect(clock.now()).toBe(real);
    clock.shift(3_600_000);
    expect(clock.now()).toBe(real + 3_600_000);
  });
});

describe('view controls', () => {
  it('drags the sky with the finger', () => {
    // Dragging right by 50 px at 0.1°/px turns the view 5.3° left (west), more near the zenith.
    const v = dragView({ az: 10, alt: 20, fov: 90 }, 50, 0, 0.1);
    expect(v.az).toBeCloseTo(10 - 5 / Math.cos((20 * Math.PI) / 180), 6);
    expect(dragView({ az: 1, alt: 0, fov: 90 }, 20, 0, 0.1).az).toBeCloseTo(359, 6);
    expect(dragView({ az: 0, alt: 89, fov: 90 }, 0, 500, 0.1).alt).toBe(89.5);
  });

  it('interpolates the short way round', () => {
    const mid = interpolateView({ az: 350, alt: 0, fov: 90 }, { az: 10, alt: 40, fov: 60 }, 0.5);
    expect(mid.az).toBeCloseTo(0, 6);
    expect(mid.alt).toBeCloseTo(20, 6);
  });
});

describe('cities', () => {
  it('guesses a city from the time zone, then the continent, then Greenwich', () => {
    expect(cityForTimeZone('Africa/Cairo').name).toBe('Cairo');
    expect(cityForTimeZone('Africa/Abidjan').timeZones[0]?.startsWith('Africa/')).toBe(true);
    expect(cityForTimeZone('Mars/Olympus_Mons')).toBe(DEFAULT_CITY);
    expect(cityForTimeZone(undefined)).toBe(DEFAULT_CITY);
  });

  it('searches by city or country, case-insensitively', () => {
    expect(searchCities('tok').map((c) => c.name)).toContain('Tokyo');
    expect(searchCities('united states').length).toBeGreaterThan(3);
    expect(searchCities('')).toHaveLength(CITIES.length);
  });

  it('has valid coordinates for every city', () => {
    for (const c of CITIES) {
      expect(Math.abs(c.latitude)).toBeLessThanOrEqual(90);
      expect(Math.abs(c.longitude)).toBeLessThanOrEqual(180);
    }
  });
});

describe('magnetic declination (WMM2025)', () => {
  it('is a few degrees east in Cairo and strongly west in north-east Canada', () => {
    const date = new Date('2026-12-19T00:00:00Z');
    const cairo = magneticDeclination(30.04, 31.24, date);
    expect(cairo).toBeGreaterThan(3);
    expect(cairo).toBeLessThan(7);
    expect(magneticDeclination(53.5, -60, date)).toBeLessThan(-12);
  });
});

describe('colours', () => {
  it('makes hot stars bluish and cool stars reddish', () => {
    const [rb, , bb] = bvToRgb(-0.3);
    const [rr, , br] = bvToRgb(1.6);
    expect(bb).toBeGreaterThan(rb);
    expect(rr).toBeGreaterThan(br);
  });

  it('darkens the sky as the Sun sets', () => {
    const lum = (c: readonly number[]) => (c[0] ?? 0) + (c[1] ?? 0) + (c[2] ?? 0);
    expect(lum(skyColors(30).zenith)).toBeGreaterThan(lum(skyColors(-5).zenith));
    expect(lum(skyColors(-5).zenith)).toBeGreaterThan(lum(skyColors(-25).zenith));
    expect(skyBrightness(-25)).toBe(0);
    expect(skyBrightness(20)).toBe(1);
  });

  it('shows fainter stars in darker skies and when zoomed in', () => {
    expect(limitingMagnitude(0, 90)).toBeGreaterThan(limitingMagnitude(1, 90));
    expect(limitingMagnitude(0, 20)).toBeGreaterThan(limitingMagnitude(0, 90));
    expect(limitingMagnitude(0, 5)).toBeLessThanOrEqual(6);
  });

  it('maps night vision to red only', () => {
    const [r, g, b] = toNight([200, 220, 255]);
    expect(r).toBeGreaterThan(150);
    expect(g).toBeLessThan(25);
    expect(b).toBeLessThan(20);
  });
});

describe('settings', () => {
  it('round-trips and repairs bad data', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };
    saveSettings(
      {
        ...DEFAULT_SETTINGS,
        night: true,
        location: {
          latitude: 10,
          longitude: 20,
          elevationM: 0,
          label: 'X',
          source: 'manual',
          accuracyM: null,
        },
      },
      storage,
    );
    const loaded = loadSettings(storage);
    expect(loaded.night).toBe(true);
    expect(loaded.location?.source).toBe('saved');
    store.set('sky-viewer:settings:v1', '{"location":{"latitude":999},"layers":{"grid":true}}');
    const repaired = loadSettings(storage);
    expect(repaired.location).toBeNull();
    expect(repaired.layers.grid).toBe(true);
    expect(repaired.layers.constellations).toBe(true);
    store.set('sky-viewer:settings:v1', 'not json');
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('list ordering and search', () => {
  const o = (
    key: string,
    kind: SkyObject['kind'],
    alt: number,
    visibility?: SkyObject['visibility'],
  ): SkyObject => ({
    key,
    name: key,
    kind,
    az: 0,
    alt,
    status: '',
    magnitude: null,
    ...(visibility ? { visibility } : {}),
  });

  it('puts visible satellites first, then the Moon and planets, then stars', () => {
    const sorted = sortForList([
      o('vega', 'star', 70),
      o('noaa', 'satellite', 40, 'eclipsed'),
      o('jupiter', 'planet', 20),
      o('iss', 'satellite', 10, 'visible'),
      o('moon', 'moon', 5),
    ]);
    expect(sorted.map((x) => x.key)).toEqual(['iss', 'moon', 'jupiter', 'noaa', 'vega']);
  });

  it('matches names and kinds', () => {
    expect(matchesQuery(o('Jupiter', 'planet', 0), 'jup')).toBe(true);
    expect(matchesQuery(o('Jupiter', 'planet', 0), 'planet')).toBe(true);
    expect(matchesQuery(o('Jupiter', 'planet', 0), 'mars')).toBe(false);
  });
});

describe('formatting', () => {
  it('describes where to look in plain words', () => {
    expect(formatDirection(315, 54.4)).toBe('54° high in the NW');
    expect(formatDirection(10, 85)).toBe('almost straight overhead');
    expect(formatDirection(180, -10)).toBe('below the horizon, S');
  });

  it('formats countdowns, distances, ages and coordinates', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    expect(formatCountdown(new Date(now.getTime() + 12 * 60_000), now)).toBe('in 12 min');
    expect(formatCountdown(new Date(now.getTime() + 3 * 3_600_000 + 5 * 60_000), now)).toBe('in 3 h 05 min');
    expect(formatCountdown(new Date(now.getTime() - 120_000), now)).toBe('2 min ago');
    expect(formatCountdown(new Date(now.getTime() + (21 * 60 + 59.7) * 60_000), now)).toBe('in 22 h 00 min');
    expect(formatCountdown(new Date(now.getTime() + 59.8 * 60_000), now)).toBe('in 1 h 00 min');
    expect(formatKm(408.4)).toBe('408 km');
    expect(formatAge(2.2)).toBe('2 days old');
    expect(formatAge(0.5)).toBe('12 hours old');
    expect(formatCoordinates(30.04, -31.24)).toBe('30.04° N, 31.24° W');
    expect(prettySatName('ISS (ZARYA)')).toBe('ISS');
    expect(prettySatName('CSS (TIANHE)')).toBe('Tiangong');
    expect(prettySatName('CRYOSAT2 [ESA]')).toBe('CRYOSAT2');
    expect(prettySatName('NOAA 19')).toBe('NOAA 19');
  });
});
