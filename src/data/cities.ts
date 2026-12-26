/**
 * A small gazetteer used when the browser cannot (or may not) report a GPS
 * position. Each city lists the IANA time zones it best represents, so a
 * sensible default can be guessed from the device's time zone alone.
 */
export interface City {
  readonly name: string;
  readonly country: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly timeZones: readonly string[];
}

export const CITIES: readonly City[] = [
  { name: 'Cairo', country: 'Egypt', latitude: 30.0444, longitude: 31.2357, timeZones: ['Africa/Cairo'] },
  { name: 'Lagos', country: 'Nigeria', latitude: 6.5244, longitude: 3.3792, timeZones: ['Africa/Lagos'] },
  { name: 'Nairobi', country: 'Kenya', latitude: -1.2921, longitude: 36.8219, timeZones: ['Africa/Nairobi'] },
  {
    name: 'Johannesburg',
    country: 'South Africa',
    latitude: -26.2041,
    longitude: 28.0473,
    timeZones: ['Africa/Johannesburg'],
  },
  {
    name: 'Casablanca',
    country: 'Morocco',
    latitude: 33.5731,
    longitude: -7.5898,
    timeZones: ['Africa/Casablanca'],
  },
  {
    name: 'London',
    country: 'United Kingdom',
    latitude: 51.5072,
    longitude: -0.1276,
    timeZones: ['Europe/London'],
  },
  {
    name: 'Paris',
    country: 'France',
    latitude: 48.8566,
    longitude: 2.3522,
    timeZones: ['Europe/Paris', 'Europe/Brussels'],
  },
  {
    name: 'Berlin',
    country: 'Germany',
    latitude: 52.52,
    longitude: 13.405,
    timeZones: ['Europe/Berlin', 'Europe/Amsterdam', 'Europe/Vienna', 'Europe/Zurich'],
  },
  { name: 'Madrid', country: 'Spain', latitude: 40.4168, longitude: -3.7038, timeZones: ['Europe/Madrid'] },
  { name: 'Rome', country: 'Italy', latitude: 41.9028, longitude: 12.4964, timeZones: ['Europe/Rome'] },
  {
    name: 'Stockholm',
    country: 'Sweden',
    latitude: 59.3293,
    longitude: 18.0686,
    timeZones: ['Europe/Stockholm', 'Europe/Oslo', 'Europe/Copenhagen'],
  },
  {
    name: 'Warsaw',
    country: 'Poland',
    latitude: 52.2297,
    longitude: 21.0122,
    timeZones: ['Europe/Warsaw', 'Europe/Prague', 'Europe/Budapest'],
  },
  {
    name: 'Athens',
    country: 'Greece',
    latitude: 37.9838,
    longitude: 23.7275,
    timeZones: ['Europe/Athens', 'Europe/Bucharest', 'Europe/Sofia'],
  },
  {
    name: 'Istanbul',
    country: 'Türkiye',
    latitude: 41.0082,
    longitude: 28.9784,
    timeZones: ['Europe/Istanbul'],
  },
  {
    name: 'Kyiv',
    country: 'Ukraine',
    latitude: 50.4501,
    longitude: 30.5234,
    timeZones: ['Europe/Kyiv', 'Europe/Kiev'],
  },
  { name: 'Moscow', country: 'Russia', latitude: 55.7558, longitude: 37.6173, timeZones: ['Europe/Moscow'] },
  {
    name: 'Dubai',
    country: 'United Arab Emirates',
    latitude: 25.2048,
    longitude: 55.2708,
    timeZones: ['Asia/Dubai', 'Asia/Muscat'],
  },
  {
    name: 'Riyadh',
    country: 'Saudi Arabia',
    latitude: 24.7136,
    longitude: 46.6753,
    timeZones: ['Asia/Riyadh', 'Asia/Kuwait', 'Asia/Qatar', 'Asia/Bahrain'],
  },
  { name: 'Tehran', country: 'Iran', latitude: 35.6892, longitude: 51.389, timeZones: ['Asia/Tehran'] },
  {
    name: 'Karachi',
    country: 'Pakistan',
    latitude: 24.8607,
    longitude: 67.0011,
    timeZones: ['Asia/Karachi'],
  },
  {
    name: 'Delhi',
    country: 'India',
    latitude: 28.6139,
    longitude: 77.209,
    timeZones: ['Asia/Kolkata', 'Asia/Calcutta'],
  },
  { name: 'Dhaka', country: 'Bangladesh', latitude: 23.8103, longitude: 90.4125, timeZones: ['Asia/Dhaka'] },
  {
    name: 'Bangkok',
    country: 'Thailand',
    latitude: 13.7563,
    longitude: 100.5018,
    timeZones: ['Asia/Bangkok', 'Asia/Ho_Chi_Minh'],
  },
  {
    name: 'Singapore',
    country: 'Singapore',
    latitude: 1.3521,
    longitude: 103.8198,
    timeZones: ['Asia/Singapore', 'Asia/Kuala_Lumpur'],
  },
  {
    name: 'Jakarta',
    country: 'Indonesia',
    latitude: -6.2088,
    longitude: 106.8456,
    timeZones: ['Asia/Jakarta'],
  },
  {
    name: 'Manila',
    country: 'Philippines',
    latitude: 14.5995,
    longitude: 120.9842,
    timeZones: ['Asia/Manila'],
  },
  {
    name: 'Hong Kong',
    country: 'China',
    latitude: 22.3193,
    longitude: 114.1694,
    timeZones: ['Asia/Hong_Kong', 'Asia/Macau'],
  },
  { name: 'Beijing', country: 'China', latitude: 39.9042, longitude: 116.4074, timeZones: ['Asia/Shanghai'] },
  { name: 'Seoul', country: 'South Korea', latitude: 37.5665, longitude: 126.978, timeZones: ['Asia/Seoul'] },
  { name: 'Tokyo', country: 'Japan', latitude: 35.6762, longitude: 139.6503, timeZones: ['Asia/Tokyo'] },
  {
    name: 'Sydney',
    country: 'Australia',
    latitude: -33.8688,
    longitude: 151.2093,
    timeZones: ['Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane'],
  },
  {
    name: 'Perth',
    country: 'Australia',
    latitude: -31.9523,
    longitude: 115.8613,
    timeZones: ['Australia/Perth'],
  },
  {
    name: 'Auckland',
    country: 'New Zealand',
    latitude: -36.8509,
    longitude: 174.7645,
    timeZones: ['Pacific/Auckland'],
  },
  {
    name: 'Honolulu',
    country: 'United States',
    latitude: 21.3069,
    longitude: -157.8583,
    timeZones: ['Pacific/Honolulu'],
  },
  {
    name: 'Anchorage',
    country: 'United States',
    latitude: 61.2181,
    longitude: -149.9003,
    timeZones: ['America/Anchorage'],
  },
  {
    name: 'Los Angeles',
    country: 'United States',
    latitude: 34.0522,
    longitude: -118.2437,
    timeZones: ['America/Los_Angeles', 'America/Vancouver', 'America/Tijuana'],
  },
  {
    name: 'Denver',
    country: 'United States',
    latitude: 39.7392,
    longitude: -104.9903,
    timeZones: ['America/Denver', 'America/Phoenix', 'America/Edmonton'],
  },
  {
    name: 'Chicago',
    country: 'United States',
    latitude: 41.8781,
    longitude: -87.6298,
    timeZones: ['America/Chicago', 'America/Winnipeg'],
  },
  {
    name: 'Mexico City',
    country: 'Mexico',
    latitude: 19.4326,
    longitude: -99.1332,
    timeZones: ['America/Mexico_City'],
  },
  {
    name: 'New York',
    country: 'United States',
    latitude: 40.7128,
    longitude: -74.006,
    timeZones: ['America/New_York', 'America/Toronto', 'America/Detroit'],
  },
  {
    name: 'Bogotá',
    country: 'Colombia',
    latitude: 4.711,
    longitude: -74.0721,
    timeZones: ['America/Bogota', 'America/Lima'],
  },
  {
    name: 'São Paulo',
    country: 'Brazil',
    latitude: -23.5558,
    longitude: -46.6396,
    timeZones: ['America/Sao_Paulo'],
  },
  {
    name: 'Buenos Aires',
    country: 'Argentina',
    latitude: -34.6037,
    longitude: -58.3816,
    timeZones: ['America/Argentina/Buenos_Aires', 'America/Montevideo'],
  },
  {
    name: 'Santiago',
    country: 'Chile',
    latitude: -33.4489,
    longitude: -70.6693,
    timeZones: ['America/Santiago'],
  },
  {
    name: 'Reykjavík',
    country: 'Iceland',
    latitude: 64.1466,
    longitude: -21.9426,
    timeZones: ['Atlantic/Reykjavik'],
  },
];

/** Greenwich, used when nothing better is known. */
export const DEFAULT_CITY: City = {
  name: 'Greenwich',
  country: 'United Kingdom',
  latitude: 51.4769,
  longitude: -0.0005,
  timeZones: [],
};

/**
 * Guesses a representative city from an IANA time-zone name: an exact match
 * first, then any city on the same continent, then Greenwich.
 */
export function cityForTimeZone(timeZone: string | undefined): City {
  if (!timeZone) return DEFAULT_CITY;
  const exact = CITIES.find((c) => c.timeZones.includes(timeZone));
  if (exact) return exact;
  const region = timeZone.split('/')[0];
  return CITIES.find((c) => c.timeZones.some((tz) => tz.split('/')[0] === region)) ?? DEFAULT_CITY;
}

export function searchCities(query: string): City[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...CITIES];
  return CITIES.filter((c) => c.name.toLowerCase().includes(q) || c.country.toLowerCase().includes(q));
}
