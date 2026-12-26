/** Where on Earth the sky is being viewed from. */
export interface Observer {
  /** Geodetic latitude in degrees, north positive. */
  readonly latitude: number;
  /** Longitude in degrees, east positive. */
  readonly longitude: number;
  /** Height above the WGS-84 ellipsoid in metres. */
  readonly elevationM: number;
}

export function isValidObserver(o: Partial<Observer> | null | undefined): o is Observer {
  return (
    o !== null &&
    o !== undefined &&
    typeof o.latitude === 'number' &&
    typeof o.longitude === 'number' &&
    Number.isFinite(o.latitude) &&
    Number.isFinite(o.longitude) &&
    Math.abs(o.latitude) <= 90 &&
    Math.abs(o.longitude) <= 180
  );
}
