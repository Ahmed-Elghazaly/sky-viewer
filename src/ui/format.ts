/** Human-friendly formatting for times, distances and sky positions. */
import { compassPoint } from '../astro/coordinates';

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayTimeFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export const formatClock = (d: Date): string => timeFmt.format(d);
export const formatDate = (d: Date): string => dateFmt.format(d);
export const formatDateTime = (d: Date): string => dateTimeFmt.format(d);

function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** "19:42", "tomorrow 05:10" or "Sat 21:03", relative to `now`. */
export function formatWhen(d: Date, now: Date): string {
  if (sameLocalDay(d, now)) return formatClock(d);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (sameLocalDay(d, tomorrow)) return `tomorrow ${formatClock(d)}`;
  return dayTimeFmt.format(d);
}

/** "in 12 min", "in 3 h 05 min", "2 min ago". */
export function formatCountdown(target: Date, now: Date): string {
  const s = Math.round((target.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(s);
  // Round to whole minutes first, so 21 h 59.6 min reads "22 h 00 min", not "21 h 60 min".
  const minutes = Math.round(abs / 60);
  let body: string;
  if (abs < 60) body = `${abs} s`;
  else if (minutes < 60) body = `${minutes} min`;
  else body = `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
  return s >= 0 ? `in ${body}` : `${body} ago`;
}

export function formatKm(km: number): string {
  if (km >= 100_000) return `${Math.round(km / 1000).toLocaleString()} thousand km`;
  return `${Math.round(km).toLocaleString()} km`;
}

/** "54° high in the NW" — the way people describe where to look. */
export function formatDirection(az: number, alt: number): string {
  if (alt < -0.5) return `below the horizon, ${compassPoint(az)}`;
  if (alt > 80) return 'almost straight overhead';
  return `${Math.round(alt)}° high in the ${compassPoint(az)}`;
}

export function formatMagnitude(mag: number): string {
  return mag.toFixed(1).replace('-', '−');
}

/** Element-set age in plain words. */
export function formatAge(days: number): string {
  const d = Math.abs(days);
  if (d < 1 / 24) return 'under an hour old';
  if (d < 1) return `${Math.round(d * 24)} hours old`;
  return `${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'} old`;
}
