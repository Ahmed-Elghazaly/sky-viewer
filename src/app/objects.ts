/**
 * One model for "a thing in the sky", shared by the list, the detail card
 * and search, regardless of whether it is a planet, a satellite or a star.
 */
import type { BodyState } from '../astro/bodies';
import { moonPhaseName } from '../astro/bodies';
import { vectorToHorizontal } from '../astro/coordinates';
import type { SatelliteObservation, SatelliteRecord, SatelliteVisibility } from '../astro/satellites';
import type { SkyCatalog } from '../data/catalog';
import { type Mat3, mulVec } from '../math/vec3';

export type SkyObjectKind = 'sun' | 'moon' | 'planet' | 'satellite' | 'star';

export interface SkyObject {
  readonly key: string;
  readonly name: string;
  readonly kind: SkyObjectKind;
  readonly az: number;
  readonly alt: number;
  /** Short plain-language status for the list ("Visible now", "In Earth's shadow"). */
  readonly status: string;
  readonly magnitude: number | null;
  readonly visibility?: SatelliteVisibility;
}

const VISIBILITY_TEXT: Record<SatelliteVisibility, string> = {
  visible: 'Visible to the eye now',
  sunlit: 'Lit by the Sun, but the sky is too bright',
  eclipsed: "In Earth's shadow, not visible",
  below: 'Below the horizon',
};

export function visibilityText(v: SatelliteVisibility): string {
  return VISIBILITY_TEXT[v];
}

export function bodyToObject(b: BodyState, moonPhaseAngle: number): SkyObject {
  const kind: SkyObjectKind = b.id === 'Sun' ? 'sun' : b.id === 'Moon' ? 'moon' : 'planet';
  let status: string;
  if (b.id === 'Moon') status = `${moonPhaseName(moonPhaseAngle)}, ${Math.round(b.phaseFraction * 100)}% lit`;
  else if (b.id === 'Sun') status = b.alt > 0 ? 'Up' : 'Set';
  else if (b.alt <= 0) status = 'Below the horizon';
  // Magnitude 6 is roughly the faintest the eye can see from a dark site.
  else
    status = `${b.magnitude <= 6 ? 'Naked eye' : 'Binoculars needed'}, magnitude ${b.magnitude.toFixed(1)}`;
  return { key: `body:${b.id}`, name: b.id, kind, az: b.az, alt: b.alt, status, magnitude: b.magnitude };
}

export function satelliteToObject(
  record: SatelliteRecord,
  obs: SatelliteObservation,
  visibility: SatelliteVisibility,
): SkyObject {
  return {
    key: `sat:${record.noradId}`,
    name: record.name,
    kind: 'satellite',
    az: obs.az,
    alt: obs.alt,
    status: VISIBILITY_TEXT[visibility],
    magnitude: null,
    visibility,
  };
}

/** Named stars currently above the horizon. */
export function namedStars(catalog: SkyCatalog, eqToEnu: Readonly<Mat3>): SkyObject[] {
  const out: SkyObject[] = [];
  for (const [index, name] of catalog.starNames) {
    const v = catalog.starVectors;
    const e = mulVec(eqToEnu, [v[index * 3] ?? 0, v[index * 3 + 1] ?? 0, v[index * 3 + 2] ?? 0]);
    const { az, alt } = vectorToHorizontal(e);
    const mag = catalog.starMagnitudes[index] ?? 6;
    out.push({
      key: `star:${index}`,
      name,
      kind: 'star',
      az,
      alt,
      status: `Star, magnitude ${mag.toFixed(1)}`,
      magnitude: mag,
    });
  }
  return out;
}

const KIND_ORDER: Record<SkyObjectKind, number> = { satellite: 0, moon: 1, planet: 2, sun: 3, star: 6 };

/**
 * Orders the "Up now" list: things you can see first (visible satellites,
 * the Moon, planets, the Sun), then other satellites (lit, then in shadow),
 * then stars; ties are broken by height in the sky.
 */
export function sortForList(objects: readonly SkyObject[]): SkyObject[] {
  const rank = (o: SkyObject): number => {
    if (o.kind === 'satellite') return o.visibility === 'visible' ? 0 : o.visibility === 'sunlit' ? 4 : 5;
    return KIND_ORDER[o.kind];
  };
  return [...objects].sort((a, b) => rank(a) - rank(b) || b.alt - a.alt);
}

export function matchesQuery(o: SkyObject, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === '' || o.name.toLowerCase().includes(q) || o.kind.includes(q);
}
