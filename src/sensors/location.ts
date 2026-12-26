/**
 * Where the user is. GPS when the browser allows it; otherwise a city
 * guessed from the device's time zone, which is good enough for planets and
 * stars (a few hundred km barely moves them) but not for satellites, so the
 * UI says clearly when the location is approximate.
 */
import type { Observer } from '../astro/observer';
import { type City, cityForTimeZone } from '../data/cities';

export type LocationSource = 'gps' | 'timezone' | 'manual' | 'saved';

export interface ObserverLocation extends Observer {
  readonly label: string;
  readonly source: LocationSource;
  /** Horizontal accuracy in metres, when known. */
  readonly accuracyM: number | null;
}

export function locationFromCity(city: City, source: LocationSource): ObserverLocation {
  return {
    latitude: city.latitude,
    longitude: city.longitude,
    elevationM: 0,
    label: city.name,
    source,
    accuracyM: null,
  };
}

export function guessLocationFromTimeZone(): ObserverLocation {
  let tz: string | undefined;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    tz = undefined;
  }
  return locationFromCity(cityForTimeZone(tz), 'timezone');
}

export function formatCoordinates(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}° ${ns}, ${Math.abs(lon).toFixed(2)}° ${ew}`;
}

export type GpsError = 'unsupported' | 'denied' | 'unavailable' | 'timeout';

/** One GPS fix. Rejects with a `GpsError` string. */
export function requestGpsLocation(timeoutMs = 12_000): Promise<ObserverLocation> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      reject(new Error('unsupported' satisfies GpsError));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, altitude, accuracy } = pos.coords;
        resolve({
          latitude,
          longitude,
          elevationM: altitude ?? 0,
          label: formatCoordinates(latitude, longitude),
          source: 'gps',
          accuracyM: accuracy,
        });
      },
      (err) => {
        const code: GpsError =
          err.code === err.PERMISSION_DENIED
            ? 'denied'
            : err.code === err.TIMEOUT
              ? 'timeout'
              : 'unavailable';
        reject(new Error(code));
      },
      // A cached fix up to 10 minutes old is fine: the sky does not care
      // about a few hundred metres.
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 600_000 },
    );
  });
}
