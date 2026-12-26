import { api } from './api.js';

/**
 * Other versions of tracks (VersionsDialog), kept in the page for an hour (as the server does), so
 * opening the window again for a track shows what was found at once: nothing is asked again. A
 * source that failed is asked again; "Search again" asks them all afresh (the server too).
 */
export const VERSION_SOURCES = ['local', 'spotify', 'bandcamp', 'youtube'];
const KEEP = 60 * 60_000;
const MAX = 60; // (tracks remembered)

/** key → { at, sources: { [source]: { status: 'loading' | 'done' | 'error', results, note, error } } } */
const found = new Map();
const keyOf = (t) => `${t.id}|${t.title}|${t.artist}|${t.album}`;

/**
 * A track's versions: what was found (and is still being found), from each source. Reuses what's
 * kept unless `fresh`; the object updates as answers come, whether or not the window still shows it.
 */
export function versionsOf(track, { fresh = false } = {}) {
  const key = keyOf(track);
  let entry = found.get(key);
  if (!entry || fresh || Date.now() - entry.at > KEEP) {
    const sources = $state({});
    entry = { at: Date.now(), sources };
    found.delete(key);
    found.set(key, entry);
    if (found.size > MAX) found.delete(found.keys().next().value);
  }
  for (const s of VERSION_SOURCES) {
    const st = entry.sources[s];
    if (!st || st.status === 'error' || (fresh && st.status !== 'loading')) ask(entry, s, track.id, fresh);
  }
  return entry;
}

function ask(entry, source, id, fresh) {
  entry.sources[source] = { status: 'loading', results: [], note: '', error: '' };
  api(`/tracks/${encodeURIComponent(id)}/variants?source=${source}${fresh ? '&fresh=1' : ''}`, { background: true })
    .then((r) => (entry.sources[source] = { status: 'done', results: r.results, note: r.note, error: '' }))
    .catch((err) => (entry.sources[source] = { status: 'error', results: [], note: '', error: err.message }));
}
