/**
 * When a service (Spotify, YouTube, Bandcamp, SoundCloud) answers "too many requests", everything that talks
 * to it waits until it's ready again instead of asking over and over (which only makes the wait
 * longer), and the page can say why things are slow (GET /api/limits).
 */
import fs from 'node:fs';
import { HttpError, sleep, writeAtomic } from './util.js';

const LABELS = { 'spotify-api': 'Spotify', 'spotify-web': 'Spotify', youtube: 'YouTube', bandcamp: 'Bandcamp', soundcloud: 'SoundCloud' };
const waits = new Map(); // key → until (ms)
const paces = new Map(); // key → { next, gap }: spacing between requests
let file = null;

export const labelOf = (key) => LABELS[key] ?? key;

/** Keeps long waits in `path` too, so a restart doesn't ask the service again too early. */
export function keepLimitsIn(path) {
  file = path;
  try {
    for (const [key, until] of Object.entries(JSON.parse(fs.readFileSync(path, 'utf8')))) {
      if (until > Date.now() && (waits.get(key) ?? 0) < until) waits.set(key, until);
    }
  } catch {}
}

/** For a backup: the waits services asked for that haven't run out ({ key: until }), or null. */
export function liveLimits() {
  const now = Date.now();
  const live = [...waits].filter(([, until]) => until > now);
  return live.length ? Object.fromEntries(live) : null;
}

/**
 * From a backup made on this same computer: its waits that haven't run out (each kept if longer
 * than the one here). Elsewhere (another connection) they wouldn't apply: the restore asks.
 */
export function adoptLimits(saved) {
  if (!saved || typeof saved !== 'object') return 0;
  let n = 0;
  for (const [key, until] of Object.entries(saved)) {
    if (typeof until === 'number' && until > Date.now() && (waits.get(key) ?? 0) < until) {
      waits.set(key, until);
      n++;
    }
  }
  if (n && file) writeAtomic(file, JSON.stringify(liveLimits() ?? {})).catch(() => {});
  return n;
}

/** Note that `key` asked us to wait `ms`. */
export function noteLimit(key, ms) {
  const until = Date.now() + Math.max(1000, ms);
  if ((waits.get(key) ?? 0) >= until) return;
  waits.set(key, until);
  const p = paces.get(key);
  if (p) p.gap = Math.min(p.gap * 2, 5000); // ask less often for a while
  if (file && ms > 60_000) {
    const now = Date.now();
    writeAtomic(file, JSON.stringify(Object.fromEntries([...waits].filter(([, u]) => u > now)))).catch(() => {});
  }
}

/**
 * Spaces requests to `key` at least `base` ms apart, all callers together (further apart for a
 * while after a "slow down", easing back as requests go through). Asking steadily below the
 * limit is what keeps a service from making Playlister wait (Spotify's waits can last a day).
 */
export async function pace(key, base) {
  let p = paces.get(key);
  if (!p) paces.set(key, (p = { next: 0, gap: base }));
  p.gap = Math.max(base, p.gap * 0.97);
  const now = Date.now();
  const at = Math.max(now, p.next);
  p.next = at + p.gap;
  if (at > now) await sleep(at - now);
}

/** How long (ms) until `key` may be asked again. */
export const limitLeft = (key) => Math.max(0, (waits.get(key) ?? 0) - Date.now());

/** "40 s", "12 min", or for long waits "about 23 h (until Tue 1:35 AM)". */
export function fmtWait(ms) {
  if (ms < 90_000) return `${Math.ceil(ms / 1000)} s`;
  if (ms < 90 * 60_000) return `${Math.ceil(ms / 60_000)} min`;
  const until = new Date(Date.now() + ms).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return `about ${Math.round(ms / 3_600_000)} h (until ${until})`;
}

/**
 * Waits longer than this aren't sat out by background work: it uses what it can (results
 * remembered from earlier searches), leaves the rest and says when to try again.
 */
export const LONG_WAIT = 31 * 60_000;

/** A "slow down" error: background work pauses for `retryAfter` ms and carries on. */
export const limitError = (key, ms) =>
  Object.assign(new HttpError(429, `${labelOf(key)} asked Playlister to slow down: try again in ${fmtWait(ms)}`), {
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
