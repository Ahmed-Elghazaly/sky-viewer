/**
 * Satellite orbits: parsing two-line element sets (TLEs), propagating them
 * with SGP4 (via satellite.js) and turning the result into what an observer
 * on the ground sees.
 */
import {
  type EciVec3,
  type GeodeticLocation,
  type SatRec,
  SatRecError,
  degreesToRadians,
  eciToEcf,
  ecfToLookAngles,
  eciToGeodetic,
  gstime,
  jday,
  propagate,
  shadowFraction,
  sunPos,
  twoline2satrec,
} from '../vendor/sgp4';
import { RAD, type Vec3, wrap360 } from '../math/vec3';
import type { Observer } from './observer';

export type SatelliteCategory = 'station' | 'bright' | 'weather' | 'science' | 'starlink' | 'other';

export interface SatelliteRecord {
  readonly name: string;
  readonly noradId: number;
  readonly category: SatelliteCategory;
  readonly satrec: SatRec;
  /** Epoch of the element set: positions get less accurate the further from it. */
  readonly epoch: Date;
}

export interface TleEntry {
  readonly name: string;
  readonly line1: string;
  readonly line2: string;
  readonly category?: SatelliteCategory;
}

/**
 * TLE line checksum: the sum of all digits, with '-' counting as 1, modulo 10.
 * Catches the corrupted lines that transcription or truncation produce.
 */
export function tleChecksum(line: string): number {
  let sum = 0;
  for (let i = 0; i < 68 && i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (c >= 48 && c <= 57) sum += c - 48;
    else if (c === 45) sum += 1;
  }
  return sum % 10;
}

export function isValidTleLine(line: string, lineNumber: 1 | 2): boolean {
  return line.length === 69 && line.startsWith(`${lineNumber} `) && tleChecksum(line) === Number(line[68]);
}

/** Splits three-line TLE text (name, line 1, line 2) into entries, skipping malformed ones. */
export function parseTleText(text: string, category?: SatelliteCategory): TleEntry[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  const entries: TleEntry[] = [];
  for (let i = 0; i + 2 < lines.length;) {
    const l1 = lines[i + 1] ?? '';
    const l2 = lines[i + 2] ?? '';
    if (isValidTleLine(l1, 1) && isValidTleLine(l2, 2)) {
      // Some feeds prefix names with "0 " (the three-line "line zero" format).
      const name = (lines[i] ?? '').replace(/^0 /, '').trim();
      entries.push({ name, line1: l1, line2: l2, ...(category ? { category } : {}) });
      i += 3;
    } else {
      i += 1; // resynchronise on the next plausible name line
    }
  }
  return entries;
}

const STATION_IDS = new Set([25544, 48274, 49044]);

/** Best-effort category when the source group does not provide one. */
export function guessCategory(name: string, noradId: number): SatelliteCategory {
  if (STATION_IDS.has(noradId) || /\b(ISS|CSS|TIANHE|TIANGONG)\b/.test(name)) return 'station';
  if (name.includes('STARLINK')) return 'starlink';
  if (/\b(NOAA|METOP|GOES|METEOR|FENGYUN|HIMAWARI|JPSS|SUOMI)\b/.test(name)) return 'weather';
  if (/\b(HST|HUBBLE|LANDSAT|SENTINEL|TERRA|AQUA|ENVISAT|CRYOSAT)\b/.test(name)) return 'science';
  return 'other';
}

/** Builds a propagatable record, or returns null if SGP4 rejects the elements. */
export function toSatelliteRecord(entry: TleEntry): SatelliteRecord | null {
  let satrec: SatRec;
  try {
    satrec = twoline2satrec(entry.line1, entry.line2);
  } catch {
    return null;
  }
  if (satrec.error !== SatRecError.None) return null;
  const noradId = Number.parseInt(entry.line2.slice(2, 7), 10);
  const epoch = new Date((satrec.jdsatepoch - 2440587.5) * 86_400_000);
  return {
    name: entry.name || `NORAD ${noradId}`,
    noradId,
    category: entry.category ?? guessCategory(entry.name.toUpperCase(), noradId),
    satrec,
    epoch,
  };
}

export interface SatelliteObservation {
  readonly az: number;
  readonly alt: number;
  /** Slant range from the observer in km. */
  readonly rangeKm: number;
  /** Height above the ellipsoid in km. */
  readonly heightKm: number;
  /** Speed relative to Earth's centre in km/s. */
  readonly speedKmS: number;
  /** Sub-satellite point. */
  readonly latitude: number;
  readonly longitude: number;
  /** 0 = in full sunlight, 1 = in Earth's full shadow (umbra). */
  readonly shadow: number;
  /** ENU unit vector towards the satellite. */
  readonly direction: Vec3;
}

export function observerToGeodetic(o: Observer): GeodeticLocation {
  return {
    latitude: degreesToRadians(o.latitude),
    longitude: degreesToRadians(o.longitude),
    height: o.elevationM / 1000,
  };
}

/** Propagates a satellite to `date`. Returns null if SGP4 fails (e.g. the orbit has decayed). */
export function propagateEci(
  record: SatelliteRecord,
  date: Date,
): { position: EciVec3<number>; velocity: EciVec3<number> } | null {
  const pv = propagate(record.satrec, date);
  if (!pv || typeof pv.position !== 'object') return null;
  return { position: pv.position, velocity: pv.velocity };
}

/**
 * Full observation of one satellite from one place at one instant, including
 * whether it is lit by the Sun (only sunlit satellites can be seen).
 */
export function observeSatellite(
  record: SatelliteRecord,
  date: Date,
  observer: GeodeticLocation,
): SatelliteObservation | null {
  const pv = propagateEci(record, date);
  if (!pv) return null;
  const gmst = gstime(date);
  const ecf = eciToEcf(pv.position, gmst);
  const look = ecfToLookAngles(observer, ecf);
  const geo = eciToGeodetic(pv.position, gmst);
  const az = wrap360(look.azimuth * RAD);
  const alt = look.elevation * RAD;
  const shadow = shadowFraction(sunPos(jday(date)).rsun, pv.position);
  const ca = Math.cos(look.elevation);
  return {
    az,
    alt,
    rangeKm: look.rangeSat,
    heightKm: geo.height,
    speedKmS: Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z),
    latitude: geo.latitude * RAD,
    longitude: geo.longitude * RAD,
    shadow,
    direction: [Math.sin(look.azimuth) * ca, Math.cos(look.azimuth) * ca, Math.sin(look.elevation)],
  };
}

/** Lightweight variant for the render loop: just the ENU direction. */
export function satelliteDirection(
  record: SatelliteRecord,
  date: Date,
  observer: GeodeticLocation,
): Vec3 | null {
  const pv = propagateEci(record, date);
  if (!pv) return null;
  const look = ecfToLookAngles(observer, eciToEcf(pv.position, gstime(date)));
  const ca = Math.cos(look.elevation);
  return [Math.sin(look.azimuth) * ca, Math.cos(look.azimuth) * ca, Math.sin(look.elevation)];
}

export type SatelliteVisibility = 'visible' | 'sunlit' | 'eclipsed' | 'below';

/**
 * Whether you could see it with your eyes right now: it must be above the
 * horizon, lit by the Sun, and the sky must be dark enough (the Sun at
 * least 6° below the horizon, the end of civil twilight).
 */
export function classifyVisibility(
  obs: { alt: number; shadow: number },
  sunAltDeg: number,
): SatelliteVisibility {
  if (obs.alt <= 0) return 'below';
  if (obs.shadow >= 0.5) return 'eclipsed';
  return sunAltDeg <= -6 ? 'visible' : 'sunlit';
}

/** Age of an element set in days at `date`. */
export function elementAgeDays(record: SatelliteRecord, date: Date): number {
  return (date.getTime() - record.epoch.getTime()) / 86_400_000;
}
