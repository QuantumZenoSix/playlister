import { dismissToast, toast } from './toast.svelte.js';
import { fmtWait } from './util.js';

const HEADERS = { 'X-Playlister': '1' };

/**
 * For something you're waiting on that takes over 4 s: a note that it's still going, and why when
 * a service is making Playlister wait. Gone as soon as it's done. → call when done
 */
function slowNotice() {
  let id = null;
  let finished = false;
  const timer = setTimeout(async () => {
    let why = ': this is taking longer than usual';
    try {
      const { limits } = await (await fetch('/api/limits', { headers: HEADERS })).json();
      // Only short waits are waited out (longer ones fail at once with their own message).
      const l = limits?.filter((x) => x.seconds <= 40).sort((a, b) => a.seconds - b.seconds)[0];
      if (l) why = `: ${l.service} asked Playlister to slow down, so it’s waiting (about ${fmtWait(l.seconds)})`;
    } catch {}
    if (!finished) id = toast(`Still working on it${why}…`, 'wait', { duration: 120_000 });
  }, 4000);
  return () => {
    finished = true;
    clearTimeout(timer);
    if (id) dismissToast(id);
  };
}

async function send(path, init) {
  try {
    return await fetch(`/api${path}`, init);
  } catch {
    throw new Error('Can’t reach the Playlister server — is `npm run dev` running?');
  }
}

/** Called when the server says "sign in" (auth.svelte.js sets it; the page then shows SignIn). */
let onSignIn = () => {};
export const whenSignInNeeded = (fn) => (onSignIn = fn);

async function fail(res) {
  const data = await res.json().catch(() => null);
  if (res.status === 401 && data?.login) onSignIn();
  return Object.assign(new Error(data?.error ?? `Request failed (${res.status})`), { status: res.status, code: data?.code });
}

/**
 * Calls the Playlister API. Resolves to parsed JSON (or the raw text with `text: true`).
 * `raw: true` sends `body` (a File/Blob) as-is instead of as JSON. `background: true` is for calls
 * nobody is waiting on (polling, checks), which don't get the "still working" note.
 */
export async function api(path, { method = 'GET', body, text = false, raw = false, background = false } = {}) {
  const done = background ? () => {} : slowNotice();
  try {
    return await request(path, { method, body, text, raw });
  } finally {
    done();
  }
}

async function request(path, { method, body, text, raw }) {
  const headers = { ...HEADERS };
  let payload;
  if (raw) {
    payload = body;
    headers['Content-Type'] = 'application/octet-stream';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await send(path, { method, headers, body: payload });
  if (!res.ok) throw await fail(res);
  return text ? res.text() : res.json();
}

/**
 * A GET whose answer carries a fingerprint (ETag): asked with the one from last time, it's
 * { unchanged: true } when nothing changed (no body sent at all), else { text, etag }.
 */
export async function apiIfChanged(path, etag = '') {
  const res = await send(path, { method: 'GET', headers: { ...HEADERS, ...(etag ? { 'If-None-Match': etag } : {}) } });
  if (res.status === 304) return { unchanged: true };
  if (!res.ok) throw await fail(res);
  return { text: await res.text(), etag: res.headers.get('etag') ?? '' };
}

/**
 * Downloads a file from the API (the auth header rules out a plain link), POSTing `body` as JSON
 * when given. Resolves to its name.
 */
export async function download(path, body) {
  const done = slowNotice();
  try {
    return await fetchFile(path, body);
  } finally {
    done();
  }
}

async function fetchFile(path, body) {
  const init =
    body === undefined
      ? { headers: HEADERS }
      : { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const res = await send(path, init);
  if (!res.ok) throw await fail(res);
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'download';
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}
