/**
 * Where satellite orbits come from, in order of preference:
 *
 * 1. A fresh local cache (younger than CelesTrak's 2-hour refresh guidance),
 *    so reloading the page never hammers the server.
 * 2. Live CelesTrak general-perturbations data (free, no API key, CORS-enabled).
 * 3. A stale cache, if the network is down (positions degrade slowly; a few
 *    days old is still good to a fraction of a degree for most satellites).
 * 4. The snapshot bundled with the app, so it always works offline and in
 *    sandboxed hosts that block outside requests.
 *
 * Every dependency (fetch, storage, clock) is injectable so the policy can
 * be unit-tested without a network.
 */
import {
  type SatelliteCategory,
  type SatelliteRecord,
  type TleEntry,
  parseTleText,
  toSatelliteRecord,
} from '../astro/satellites';

export interface CelestrakGroup {
  readonly group: string;
  readonly category: SatelliteCategory;
  readonly label: string;
}

export const DEFAULT_GROUPS: readonly CelestrakGroup[] = [
  { group: 'stations', category: 'station', label: 'Space stations' },
  { group: 'visual', category: 'bright', label: 'Brightest satellites' },
  { group: 'weather', category: 'weather', label: 'Weather satellites' },
];

export const STARLINK_GROUP: CelestrakGroup = { group: 'starlink', category: 'starlink', label: 'Starlink' };

export type DataSourceKind = 'live' | 'cache' | 'stale-cache' | 'snapshot';

export interface SatelliteDataset {
  readonly records: SatelliteRecord[];
  readonly source: DataSourceKind;
  /** When the underlying element sets were downloaded. */
  readonly fetchedAt: Date;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LoadOptions {
  readonly groups?: readonly CelestrakGroup[];
  readonly fetchImpl?: typeof fetch;
  readonly storage?: StorageLike | null;
  readonly now?: () => number;
  readonly snapshotUrl?: string;
  readonly timeoutMs?: number;
}

interface CachedGroup {
  readonly fetchedAt: number;
  readonly text: string;
}

interface Snapshot {
  readonly generatedAt: string;
  readonly satellites: readonly TleEntry[];
}

const CACHE_PREFIX = 'sky-viewer:tle:';
export const FRESH_MS = 2 * 60 * 60 * 1000;
export const STALE_LIMIT_MS = 14 * 24 * 60 * 60 * 1000;

export function celestrakUrl(group: string): string {
  return `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=tle`;
}

const CATEGORY_PRIORITY: Record<SatelliteCategory, number> = {
  station: 0,
  bright: 1,
  science: 2,
  weather: 3,
  other: 4,
  starlink: 5,
};

/**
 * Merges entries from several groups. A satellite can be in more than one
 * group (the ISS is in both "stations" and "visual"); the most specific
 * category wins.
 */
export function mergeEntries(entries: readonly TleEntry[]): SatelliteRecord[] {
  const byId = new Map<number, SatelliteRecord>();
  for (const entry of entries) {
    const record = toSatelliteRecord(entry);
    if (!record) continue;
    const existing = byId.get(record.noradId);
    if (!existing || CATEGORY_PRIORITY[record.category] < CATEGORY_PRIORITY[existing.category]) {
      byId.set(record.noradId, record);
    }
  }
  return [...byId.values()];
}

function readCache(storage: StorageLike | null, group: string): CachedGroup | null {
  try {
    const raw = storage?.getItem(CACHE_PREFIX + group);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedGroup>;
    return typeof parsed.fetchedAt === 'number' && typeof parsed.text === 'string'
      ? { fetchedAt: parsed.fetchedAt, text: parsed.text }
      : null;
  } catch {
    return null;
  }
}

function writeCache(storage: StorageLike | null, group: string, value: CachedGroup): void {
  try {
    storage?.setItem(CACHE_PREFIX + group, JSON.stringify(value));
  } catch {
    // Quota exceeded or storage disabled: caching is an optimisation only.
  }
}

async function fetchText(fetchImpl: typeof fetch, url: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // some sandboxed frames throw on access
  }
}

/** Loads one group, preferring fresh cache, then network, then stale cache. */
async function loadGroup(
  g: CelestrakGroup,
  opts: Required<Omit<LoadOptions, 'groups' | 'storage'>> & { storage: StorageLike | null },
): Promise<{ entries: TleEntry[]; kind: DataSourceKind; fetchedAt: number } | null> {
  const now = opts.now();
  const cached = readCache(opts.storage, g.group);
  if (cached && now - cached.fetchedAt < FRESH_MS) {
    return { entries: parseTleText(cached.text, g.category), kind: 'cache', fetchedAt: cached.fetchedAt };
  }
  try {
    const text = await fetchText(opts.fetchImpl, celestrakUrl(g.group), opts.timeoutMs);
    const entries = parseTleText(text, g.category);
    if (entries.length === 0) throw new Error(`No valid element sets in group ${g.group}`);
    writeCache(opts.storage, g.group, { fetchedAt: now, text });
    return { entries, kind: 'live', fetchedAt: now };
  } catch {
    if (cached && now - cached.fetchedAt < STALE_LIMIT_MS) {
      return {
        entries: parseTleText(cached.text, g.category),
        kind: 'stale-cache',
        fetchedAt: cached.fetchedAt,
      };
    }
    return null;
  }
}

const KIND_RANK: Record<DataSourceKind, number> = { live: 0, cache: 1, 'stale-cache': 2, snapshot: 3 };

export async function loadSatellites(options: LoadOptions = {}): Promise<SatelliteDataset> {
  const opts = {
    fetchImpl: options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args)),
    storage: options.storage === undefined ? defaultStorage() : options.storage,
    now: options.now ?? Date.now,
    snapshotUrl: options.snapshotUrl ?? './data/tle-snapshot.json',
    timeoutMs: options.timeoutMs ?? 8000,
  };
  const groups = options.groups ?? DEFAULT_GROUPS;

  const results = await Promise.all(groups.map((g) => loadGroup(g, opts)));
  const loaded = results.filter((r): r is NonNullable<typeof r> => r !== null);

  if (loaded.length > 0) {
    // Report the weakest source among the groups, and the oldest download.
    const worst = loaded.reduce((a, b) => (KIND_RANK[b.kind] > KIND_RANK[a.kind] ? b : a));
    const oldest = Math.min(...loaded.map((r) => r.fetchedAt));
    return {
      records: mergeEntries(loaded.flatMap((r) => r.entries)),
      source: worst.kind,
      fetchedAt: new Date(oldest),
    };
  }

  const snapshot = (await (await opts.fetchImpl(opts.snapshotUrl)).json()) as Snapshot;
  return {
    records: mergeEntries(snapshot.satellites),
    source: 'snapshot',
    fetchedAt: new Date(snapshot.generatedAt),
  };
}
