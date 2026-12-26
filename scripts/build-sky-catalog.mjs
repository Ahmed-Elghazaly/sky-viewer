#!/usr/bin/env node
/**
 * Builds the compact star / constellation / Milky Way catalog that ships with
 * the app (src/data/sky-catalog.json).
 *
 * Source: the GeoJSON data files of d3-celestial (BSD-3-Clause, Olaf Frohn),
 * which in turn derive from the XHIP Hipparcos compilation, the IAU
 * constellation pages and the Milky Way Outline Catalog by Jose R. Vieira.
 * See THIRD_PARTY_NOTICES.md for full attribution.
 *
 * Usage:
 *   node scripts/build-sky-catalog.mjs [path/to/d3-celestial/data]
 *
 * Without an argument the script fetches the pinned d3-celestial tarball with
 * `npm pack` into a temporary directory, so the output is reproducible.
 *
 * Output format (all angles in degrees, J2000 equatorial):
 *   stars:          [ra, dec, mag, bv][]          sorted brightest first
 *   starNames:      { [index into stars]: name }  proper names for bright stars
 *   lines:          [[ra, dec, ra, dec, ...], ...] constellation stick figures
 *   constellations: [abbr, name, ra, dec][]       label anchor points
 *   milkyWay:       [ra, dec, level][]            equal-area samples, level 1-5
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { geoContains } from 'd3-geo';

const D3_CELESTIAL_VERSION = '0.7.35';
const STAR_MAG_LIMIT = 6.0;
const NAMED_STAR_MAG_LIMIT = 3.0;
const MILKY_WAY_STEP_DEG = 1.5;
const OUTPUT = resolve('src/data/sky-catalog.json');

function locateData() {
  if (process.argv[2]) return resolve(process.argv[2]);
  const dir = mkdtempSync(join(tmpdir(), 'd3c-'));
  execFileSync('npm', ['pack', `d3-celestial@${D3_CELESTIAL_VERSION}`, '--silent'], { cwd: dir });
  execFileSync('tar', ['-xzf', `d3-celestial-${D3_CELESTIAL_VERSION}.tgz`], { cwd: dir });
  return join(dir, 'package', 'data');
}

const read = (dir, file) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
/** GeoJSON longitude (-180..180) back to right ascension (0..360). */
const toRa = (lon) => (lon < 0 ? lon + 360 : lon);
const round = (x, digits) => Number(x.toFixed(digits));

const dataDir = locateData();

// ── Stars ────────────────────────────────────────────────────────────────────
const starFeatures = read(dataDir, 'stars.6.json')
  .features.filter((f) => f.properties.mag <= STAR_MAG_LIMIT)
  .sort((a, b) => a.properties.mag - b.properties.mag);

const names = read(dataDir, 'starnames.json');
const stars = [];
const starNames = {};
for (const f of starFeatures) {
  const [lon, lat] = f.geometry.coordinates;
  const bv = Number.parseFloat(f.properties.bv);
  stars.push([
    round(toRa(lon), 3),
    round(lat, 3),
    round(f.properties.mag, 2),
    Number.isFinite(bv) ? round(bv, 2) : 0.6,
  ]);
  const name = names[String(f.id)]?.name;
  if (name && f.properties.mag <= NAMED_STAR_MAG_LIMIT) starNames[stars.length - 1] = name;
}

// ── Constellation lines and labels ───────────────────────────────────────────
const lines = [];
for (const f of read(dataDir, 'constellations.lines.json').features) {
  for (const polyline of f.geometry.coordinates) {
    lines.push(polyline.flatMap(([lon, lat]) => [round(toRa(lon), 2), round(lat, 2)]));
  }
}
const constellations = read(dataDir, 'constellations.json').features.map((f) => {
  const [lon, lat] = f.geometry.coordinates;
  return [f.id, f.properties.name, round(toRa(lon), 2), round(lat, 2)];
});

// ── Milky Way: sample the nested outline polygons on an equal-area grid ──────
// Rendering arbitrary spherical polygons through a perspective camera needs
// robust clipping; a cloud of soft sprites gives the same look for free and
// projects exactly like stars do.
const mwFeatures = read(dataDir, 'mw.json').features; // ol1 (faint) … ol5 (bright)
const galacticCentre = [266.4 - 360, -28.9];
const galacticPole = [192.86 - 360, 27.13];
// d3 polygons are winding-sensitive. Verify the orientation once and invert
// the test if the data happens to be wound the other way.
const invert = !geoContains(mwFeatures[0], galacticCentre) && geoContains(mwFeatures[0], galacticPole);
const contains = (feature, point) => geoContains(feature, point) !== invert;
if (!contains(mwFeatures[0], galacticCentre) || contains(mwFeatures[0], galacticPole)) {
  throw new Error('Milky Way outline orientation check failed');
}

// Deterministic jitter (a tiny LCG) hides the sampling grid when rendered.
let seed = 42;
const jitter = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296 - 0.5;
};
const milkyWay = [];
for (let dec = -90 + MILKY_WAY_STEP_DEG / 2; dec < 90; dec += MILKY_WAY_STEP_DEG) {
  const raStep = MILKY_WAY_STEP_DEG / Math.max(Math.cos((dec * Math.PI) / 180), 0.05);
  for (let ra = raStep / 2; ra < 360; ra += raStep) {
    const jRa = ra + jitter() * raStep * 0.9;
    const jDec = Math.max(-89.9, Math.min(89.9, dec + jitter() * MILKY_WAY_STEP_DEG * 0.9));
    const point = [jRa > 180 ? jRa - 360 : jRa < -180 ? jRa + 360 : jRa, jDec];
    let level = 0;
    for (let i = 0; i < mwFeatures.length; i++) {
      if (contains(mwFeatures[i], point)) level = i + 1;
      else break; // outlines are nested: brighter levels sit inside fainter ones
    }
    if (level > 0) milkyWay.push([round(((jRa % 360) + 360) % 360, 2), round(jDec, 2), level]);
  }
}

const catalog = {
  source: `d3-celestial@${D3_CELESTIAL_VERSION}`,
  stars,
  starNames,
  lines,
  constellations,
  milkyWay,
};
writeFileSync(OUTPUT, JSON.stringify(catalog));
console.log(
  `Wrote ${OUTPUT}: ${stars.length} stars, ${Object.keys(starNames).length} names, ` +
    `${lines.length} line strips, ${constellations.length} constellations, ${milkyWay.length} Milky Way samples`,
);
