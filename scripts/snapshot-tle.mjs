#!/usr/bin/env node
/**
 * Refreshes the bundled offline orbit snapshot (public/data/tle-snapshot.json).
 *
 * The app always tries live CelesTrak data first; this snapshot is only the
 * fallback for offline use and for sandboxed demo hosts that block network
 * requests. Re-run it before publishing a demo so the snapshot is fresh:
 *
 *   npm run data:tle
 *
 * CelesTrak asks clients not to download the same group more than once every
 * two hours; running this by hand is well within that.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const GROUPS = [
  { group: 'stations', category: 'station' },
  { group: 'visual', category: 'bright' },
  { group: 'weather', category: 'weather' },
];
const OUTPUT = resolve('public/data/tle-snapshot.json');

function checksum(line) {
  let sum = 0;
  for (const c of line.slice(0, 68)) sum += c === '-' ? 1 : /\d/.test(c) ? Number(c) : 0;
  return sum % 10;
}
const valid = (line, n) => line.length === 69 && line[0] === String(n) && checksum(line) === Number(line[68]);

const seen = new Set();
const satellites = [];
for (const { group, category } of GROUPS) {
  const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=tle`;
  const res = await fetch(url, { headers: { 'User-Agent': 'sky-viewer-snapshot/1.0' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  const lines = (await res.text())
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
  for (let i = 0; i + 2 < lines.length; i += 3) {
    const [name, line1, line2] = lines.slice(i, i + 3);
    const id = line2.slice(2, 7);
    if (!valid(line1, 1) || !valid(line2, 2) || seen.has(id)) continue;
    seen.add(id);
    satellites.push({ name: name.trim(), category, line1, line2 });
  }
}

writeFileSync(
  OUTPUT,
  JSON.stringify({ generatedAt: new Date().toISOString(), source: 'CelesTrak GP data', satellites }, null, 1),
);
console.log(`Wrote ${satellites.length} satellites to ${OUTPUT}`);
