import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TleEntry } from '../src/astro/satellites';

interface Snapshot {
  generatedAt: string;
  satellites: TleEntry[];
}

export const snapshot = JSON.parse(
  readFileSync(resolve('public/data/tle-snapshot.json'), 'utf8'),
) as Snapshot;

export function entry(name: string): TleEntry {
  const e = snapshot.satellites.find((s) => s.name === name);
  if (!e) throw new Error(`fixture ${name} missing`);
  return e;
}

/** ISS elements (from the snapshot) and a time close to their epoch. */
export const ISS = entry('ISS (ZARYA)');
export const HST = entry('HST');
export const GOES16 = entry('GOES 16');
export const NEAR_EPOCH = new Date('2026-12-18T12:00:00Z');

export const CAIRO = { latitude: 30.0444, longitude: 31.2357, elevationM: 23 };
