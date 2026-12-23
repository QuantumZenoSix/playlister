/**
 * When a service (Spotify, YouTube, Bandcamp) answers "too many requests", everything that talks
 * to it waits until it's ready again instead of asking over and over (which only makes the wait
 * longer), and the page can say why things are slow (GET /api/limits).
 */
import { HttpError, sleep } from './util.js';

const LABELS = { 'spotify-api': 'Spotify', 'spotify-web': 'Spotify', youtube: 'YouTube', bandcamp: 'Bandcamp' };
const waits = new Map(); // key → until (ms)

export const labelOf = (key) => LABELS[key] ?? key;

/** Note that `key` asked us to wait `ms`. */
export function noteLimit(key, ms) {
  const until = Date.now() + Math.max(1000, ms);
  if ((waits.get(key) ?? 0) < until) waits.set(key, until);
}

/** How long (ms) until `key` may be asked again. */
export const limitLeft = (key) => Math.max(0, (waits.get(key) ?? 0) - Date.now());

export const fmtWait = (ms) => (ms < 90_000 ? `${Math.ceil(ms / 1000)} s` : `${Math.ceil(ms / 60_000)} min`);

/** A "slow down" error: background work pauses for `retryAfter` ms and carries on. */
export const limitError = (key, ms) =>
  Object.assign(new HttpError(429, `${labelOf(key)} asked Playlister to slow down: trying again in ${fmtWait(ms)}`), {
    retryAfter: ms,
    service: key,
  });

/**
 * Waits until `key` may be asked again, if that's within `maxWait` ms (for something you're
 * waiting on); otherwise throws a limitError at once (background work pauses on its own).
 */
export async function whenReady(key, maxWait = 0) {
  const left = limitLeft(key);
  if (!left) return;
  if (left <= maxWait) return sleep(left);
  throw limitError(key, left);
}

/** "Retry-After" in ms (seconds or a date), else `fallback`. */
export function retryAfter(res, fallback) {
  const v = res.headers.get('retry-after');
  if (!v) return fallback;
  const s = Number(v);
  if (Number.isFinite(s)) return s * 1000;
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(1000, at - Date.now()) : fallback;
}

/** What's waiting right now, for the page: [{ service, seconds }]. */
export function currentLimits() {
  const out = new Map();
  for (const [key, until] of waits) {
    const seconds = Math.ceil((until - Date.now()) / 1000);
    if (seconds > 0) out.set(labelOf(key), Math.max(out.get(labelOf(key)) ?? 0, seconds));
  }
  return [...out].map(([service, seconds]) => ({ service, seconds }));
}
