import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GROUPS,
  FRESH_MS,
  STALE_LIMIT_MS,
  type StorageLike,
  celestrakUrl,
  loadSatellites,
  mergeEntries,
} from '../src/data/tleSource';
import { HST, ISS, snapshot } from './fixtures';

const tleText = (...entries: { name: string; line1: string; line2: string }[]): string =>
  entries.map((e) => `${e.name}\n${e.line1}\n${e.line2}`).join('\n');

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
}

const NOW = Date.parse('2026-12-19T12:00:00Z');
const groups = [DEFAULT_GROUPS[0]].filter((g) => g !== undefined);

const urlOf = (u: string | URL | Request): string =>
  typeof u === 'string' ? u : u instanceof URL ? u.href : u.url;

function response(body: string, ok = true): Response {
  return new Response(body, { status: ok ? 200 : 503 });
}

describe('celestrakUrl', () => {
  it('asks for the TLE format of a group', () => {
    expect(celestrakUrl('stations')).toBe(
      'https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle',
    );
  });
});

describe('mergeEntries', () => {
  it('deduplicates by catalog number, keeping the most specific category', () => {
    const merged = mergeEntries([
      { ...ISS, category: 'bright' },
      { ...ISS, category: 'station' },
      { ...HST, category: 'bright' },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.find((r) => r.noradId === 25544)?.category).toBe('station');
  });
});

describe('loadSatellites', () => {
  it('downloads live data and caches it', async () => {
    const storage = new MemoryStorage();
    const fetchImpl = vi.fn(() => Promise.resolve(response(tleText(ISS, HST))));
    const ds = await loadSatellites({ groups, storage, fetchImpl, now: () => NOW });
    expect(ds.source).toBe('live');
    expect(ds.records).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(storage.map.size).toBe(1);
  });

  it('uses a fresh cache without touching the network (CelesTrak asks for ≥2 h between downloads)', async () => {
    const storage = new MemoryStorage();
    await loadSatellites({
      groups,
      storage,
      fetchImpl: () => Promise.resolve(response(tleText(ISS))),
      now: () => NOW,
    });
    const fetchImpl = vi.fn(() => Promise.resolve(response('')));
    const ds = await loadSatellites({ groups, storage, fetchImpl, now: () => NOW + FRESH_MS - 1000 });
    expect(ds.source).toBe('cache');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('falls back to a stale cache when offline', async () => {
    const storage = new MemoryStorage();
    await loadSatellites({
      groups,
      storage,
      fetchImpl: () => Promise.resolve(response(tleText(ISS))),
      now: () => NOW,
    });
    const ds = await loadSatellites({
      groups,
      storage,
      fetchImpl: () => Promise.reject(new TypeError('offline')),
      now: () => NOW + FRESH_MS * 3,
    });
    expect(ds.source).toBe('stale-cache');
    expect(ds.fetchedAt.getTime()).toBe(NOW);
  });

  it('ignores caches older than the stale limit and uses the bundled snapshot', async () => {
    const storage = new MemoryStorage();
    await loadSatellites({
      groups,
      storage,
      fetchImpl: () => Promise.resolve(response(tleText(ISS))),
      now: () => NOW,
    });
    const fetchImpl = vi.fn((url: string | URL | Request) =>
      urlOf(url).includes('snapshot')
        ? Promise.resolve(response(JSON.stringify(snapshot)))
        : Promise.reject(new TypeError('blocked')),
    );
    const ds = await loadSatellites({ groups, storage, fetchImpl, now: () => NOW + STALE_LIMIT_MS + 1 });
    expect(ds.source).toBe('snapshot');
    expect(ds.records.length).toBe(snapshot.satellites.length);
  });

  it('treats an HTTP error or an empty body as a failure', async () => {
    const fetchImpl = vi.fn((url: string | URL | Request) =>
      urlOf(url).includes('snapshot')
        ? Promise.resolve(response(JSON.stringify(snapshot)))
        : Promise.resolve(response('<html>rate limited</html>', false)),
    );
    const ds = await loadSatellites({ groups, storage: null, fetchImpl, now: () => NOW });
    expect(ds.source).toBe('snapshot');
  });

  it('survives storage that throws', async () => {
    const storage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceeded');
      },
    };
    const ds = await loadSatellites({
      groups,
      storage,
      fetchImpl: () => Promise.resolve(response(tleText(ISS))),
      now: () => NOW,
    });
    expect(ds.source).toBe('live');
  });
});
