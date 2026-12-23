const HEADERS = { 'X-Playlister': '1' };

async function send(path, init) {
  try {
    return await fetch(`/api${path}`, init);
  } catch {
    throw new Error('Can’t reach the Playlister server — is `npm run dev` running?');
  }
}

async function fail(res) {
  const data = await res.json().catch(() => null);
  return new Error(data?.error ?? `Request failed (${res.status})`);
}

/**
 * Calls the Playlister API. Resolves to parsed JSON (or the raw text with `text: true`).
 * `raw: true` sends `body` (a File/Blob) as-is instead of as JSON.
 */
export async function api(path, { method = 'GET', body, text = false, raw = false } = {}) {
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

/** Downloads a file from the API (the auth header rules out a plain link). Resolves to its name. */
/** Downloads a file from the API (POSTing `body` as JSON when given). */
export async function download(path, body) {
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
