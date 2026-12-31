export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Stable hue (0–359) for a string — used for generated playlist art. */
/** A total length in words: "4 hr 12 min", "38 min". */
export function fmtLong(sec) {
  const m = Math.round((Number(sec) || 0) / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
}

export function hue(str) {
  let h = 2166136261;
  for (const ch of String(str)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 360;
}

export function initials(name) {
  const words = String(name)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const first = (w) => (w ? Array.from(w)[0] : '');
  return (first(words[0]) + first(words[1])).toUpperCase();
}

export const titleCase = (key) =>
  String(key)
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');

export const playlistHref = (name) => `#/p/${encodeURIComponent(name)}`;

const counts = new Intl.NumberFormat();
export const fmtCount = (n) => counts.format(n);

/** Time left, short: "40 s", "12 min", "1 h 20 min". */
export function fmtLeft(s) {
  if (s < 90) return `${Math.max(1, Math.round(s))} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** A wait in seconds: "40 s", "12 min", or "about 23 h (until Wed 9:41 PM)". */
export function fmtWait(s) {
  if (s < 90) return `${Math.max(1, Math.ceil(s))} s`;
  if (s < 90 * 60) return `${Math.ceil(s / 60)} min`;
  const until = new Date(Date.now() + s * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return `about ${Math.round(s / 3600)} h (until ${until})`;
}

/** "a/b/c.flac" → "a/b" ; "c.flac" → "" (works for "/abs" and "~/…" paths too) */
export const dirname = (p) => {
  const i = String(p).lastIndexOf('/');
  return i > 0 ? p.slice(0, i) : i === 0 ? '/' : '';
};

export const basename = (p) => String(p).slice(String(p).lastIndexOf('/') + 1);

/**
 * Copies text to the clipboard. → whether it worked. (The Clipboard API needs a secure page, which
 * a Playlister opened by its network address isn't; the older copy command still works there.)
 */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {}
  area.remove();
  return ok;
}

/** A length of time in words: "45 s", "38 min", "4 hr 12 min", "3 days 4 hr", "142 days". */
export function fmtSpan(sec) {
  sec = Math.max(0, Number(sec) || 0);
  if (sec < 60) return `${Math.round(sec)} s`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} hr${m % 60 ? ` ${m % 60} min` : ''}`;
  const d = Math.floor(h / 24);
  return `${fmtCount(d)} days${h % 24 && d < 10 ? ` ${h % 24} hr` : ''}`;
}

const rel = typeof Intl !== 'undefined' ? new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }) : null;
/** How long ago: "just now", "5 minutes ago", "yesterday", or a date for over a month. */
export function fmtAgo(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return rel.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rel.format(-Math.round(s / 3600), 'hour');
  if (s < 30 * 86400) return rel.format(-Math.round(s / 86400), 'day');
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

/** A plain day ('2026-12-20') as a local date (new Date alone takes it as UTC: the day before, west of it). */
export const fmtDay = (day) => new Date(`${day}T00:00`).toLocaleDateString();
