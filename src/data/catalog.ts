/**
 * The background sky: stars, constellation figures and the Milky Way,
 * converted once at load time into J2000 unit vectors in flat typed arrays.
 * Each frame the renderer applies a single rotation matrix to all of them.
 */
import { equatorialToVector } from '../astro/coordinates';

export interface RawCatalog {
  readonly source: string;
  readonly stars: readonly (readonly [number, number, number, number])[];
  readonly starNames: Readonly<Record<string, string>>;
  readonly lines: readonly (readonly number[])[];
  readonly constellations: readonly (readonly [string, string, number, number])[];
  readonly milkyWay: readonly (readonly [number, number, number])[];
}

export interface SkyCatalog {
  readonly starCount: number;
  /** xyz triplets, J2000 equatorial unit vectors. */
  readonly starVectors: Float32Array;
  readonly starMagnitudes: Float32Array;
  /** B–V colour index (blue stars negative, red stars around +1.5). */
  readonly starColors: Float32Array;
  readonly starNames: ReadonlyMap<number, string>;
  /** Constellation stick figures: each strip is a flat xyz array. */
  readonly lineStrips: readonly Float32Array[];
  readonly constellations: readonly { abbr: string; name: string; vector: Float32Array }[];
  readonly milkyWayVectors: Float32Array;
  readonly milkyWayLevels: Uint8Array;
}

export function buildCatalog(raw: RawCatalog): SkyCatalog {
  const n = raw.stars.length;
  const starVectors = new Float32Array(n * 3);
  const starMagnitudes = new Float32Array(n);
  const starColors = new Float32Array(n);
  raw.stars.forEach(([ra, dec, mag, bv], i) => {
    starVectors.set(equatorialToVector(ra, dec), i * 3);
    starMagnitudes[i] = mag;
    starColors[i] = bv;
  });

  const lineStrips = raw.lines.map((strip) => {
    const out = new Float32Array((strip.length / 2) * 3);
    for (let i = 0; i + 1 < strip.length; i += 2) {
      out.set(equatorialToVector(strip[i] ?? 0, strip[i + 1] ?? 0), (i / 2) * 3);
    }
    return out;
  });

  const milkyWayVectors = new Float32Array(raw.milkyWay.length * 3);
  const milkyWayLevels = new Uint8Array(raw.milkyWay.length);
  raw.milkyWay.forEach(([ra, dec, level], i) => {
    milkyWayVectors.set(equatorialToVector(ra, dec), i * 3);
    milkyWayLevels[i] = level;
  });

  return {
    starCount: n,
    starVectors,
    starMagnitudes,
    starColors,
    starNames: new Map(Object.entries(raw.starNames).map(([k, v]) => [Number(k), v])),
    lineStrips,
    constellations: raw.constellations.map(([abbr, name, ra, dec]) => ({
      abbr,
      name,
      vector: new Float32Array(equatorialToVector(ra, dec)),
    })),
    milkyWayVectors,
    milkyWayLevels,
  };
}

/** Fetches and builds the catalog, reporting download progress in bytes. */
export async function loadCatalog(url: string, onProgress?: (bytes: number) => void): Promise<SkyCatalog> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Could not load the star catalog (HTTP ${res.status})`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    onProgress?.(received);
  }
  const text = new TextDecoder().decode(await new Blob(chunks as BlobPart[]).arrayBuffer());
  return buildCatalog(JSON.parse(text) as RawCatalog);
}
