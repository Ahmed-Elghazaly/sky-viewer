/**
 * Sun, Moon and planets, computed with Astronomy Engine (VSOP87 / ELP
 * based, accurate to well under an arcminute — far better than a phone's
 * compass can use).
 */
import * as Astronomy from 'astronomy-engine';
import { type Horizontal, toAstronomyObserver } from './coordinates';
import type { Observer } from './observer';

export type SolarSystemBodyId =
  'Sun' | 'Moon' | 'Mercury' | 'Venus' | 'Mars' | 'Jupiter' | 'Saturn' | 'Uranus' | 'Neptune';

export const SOLAR_SYSTEM_BODIES: readonly SolarSystemBodyId[] = [
  'Sun',
  'Moon',
  'Mercury',
  'Venus',
  'Mars',
  'Jupiter',
  'Saturn',
  'Uranus',
  'Neptune',
];

export interface BodyState extends Horizontal {
  readonly id: SolarSystemBodyId;
  /** Apparent visual magnitude (lower is brighter). */
  readonly magnitude: number;
  /** Distance from the observer in astronomical units. */
  readonly distanceAu: number;
  /** Fraction of the visible disc that is lit, 0..1. */
  readonly phaseFraction: number;
  /** Angular diameter in degrees. */
  readonly diameterDeg: number;
}

/** Mean equatorial radii in km, for angular size. */
const RADIUS_KM: Record<SolarSystemBodyId, number> = {
  Sun: 695_700,
  Moon: 1_737.4,
  Mercury: 2_439.7,
  Venus: 6_051.8,
  Mars: 3_396.2,
  Jupiter: 71_492,
  Saturn: 60_268,
  Uranus: 25_559,
  Neptune: 24_764,
};

const KM_PER_AU = 149_597_870.7;

/** Computes apparent (refracted) horizontal positions for every body. */
export function computeBodies(date: Date, observer: Observer): BodyState[] {
  const obs = toAstronomyObserver(observer);
  return SOLAR_SYSTEM_BODIES.map((id) => {
    const body = Astronomy.Body[id];
    const eq = Astronomy.Equator(body, date, obs, true, true);
    const hor = Astronomy.Horizon(date, obs, eq.ra, eq.dec, 'normal');
    const illum = Astronomy.Illumination(body, date);
    return {
      id,
      az: hor.azimuth,
      alt: hor.altitude,
      magnitude: illum.mag,
      distanceAu: eq.dist,
      phaseFraction: id === 'Sun' ? 1 : illum.phase_fraction,
      diameterDeg: (2 * Math.atan(RADIUS_KM[id] / (eq.dist * KM_PER_AU)) * 180) / Math.PI,
    };
  });
}

/** The Sun's apparent altitude in degrees, used for sky colour and visibility. */
export function sunAltitude(date: Date, observer: Observer): number {
  const obs = toAstronomyObserver(observer);
  const eq = Astronomy.Equator(Astronomy.Body.Sun, date, obs, true, true);
  return Astronomy.Horizon(date, obs, eq.ra, eq.dec, 'normal').altitude;
}

export type SkyPhase = 'day' | 'civil' | 'nautical' | 'astronomical' | 'night';

/** Classifies the sky by the Sun's altitude, using the standard twilight limits. */
export function skyPhase(sunAltDeg: number): SkyPhase {
  if (sunAltDeg > -0.833) return 'day';
  if (sunAltDeg > -6) return 'civil';
  if (sunAltDeg > -12) return 'nautical';
  if (sunAltDeg > -18) return 'astronomical';
  return 'night';
}

/** Moon phase as an angle (0 = new, 90 = first quarter, 180 = full, 270 = last quarter). */
export function moonPhaseAngle(date: Date): number {
  return Astronomy.MoonPhase(date);
}

export function moonPhaseName(phaseAngle: number): string {
  const names = [
    'New Moon',
    'Waxing crescent',
    'First quarter',
    'Waxing gibbous',
    'Full Moon',
    'Waning gibbous',
    'Last quarter',
    'Waning crescent',
  ];
  return names[Math.round(phaseAngle / 45) % 8] ?? 'New Moon';
}

export interface RiseSet {
  readonly rise: Date | null;
  readonly set: Date | null;
}

/** Next rise and set within the coming day, or null where it does not happen. */
export function nextRiseSet(id: SolarSystemBodyId, date: Date, observer: Observer): RiseSet {
  const obs = toAstronomyObserver(observer);
  const body = Astronomy.Body[id];
  const rise = Astronomy.SearchRiseSet(body, obs, 1, date, 1.1);
  const set = Astronomy.SearchRiseSet(body, obs, -1, date, 1.1);
  return { rise: rise?.date ?? null, set: set?.date ?? null };
}
