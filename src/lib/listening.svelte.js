import { api } from './api.js';

/**
 * What you listen to, for Stats. The player tells this about each track it plays; once you've
 * heard half a minute of it (or half of a shorter track), it counts as a play, saved to the
 * server's play log (data/plays.csv) when the track stops.
 *
 * Only time actually heard counts: seeking ahead doesn't, nor does time paused. A play is kept in
 * the browser until the server has it (every 10 s while playing too), so a closed tab, a crash or
 * the server being away loses nothing: what's left is sent the next time Playlister opens. Each play
 * has an id, so one sent twice is only counted once.
 */
const PENDING_KEY = 'playlister:plays-pending';
const OPEN_PREFIX = 'playlister:listening:'; // + this tab: the play in progress
const tab = Math.random().toString(36).slice(2, 10);
const openKey = OPEN_PREFIX + tab;
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

/** A play counts once heard for half a minute (or half of a shorter track). */
const counts = (p) => p.seconds >= Math.min(30, p.duration > 0 ? p.duration / 2 : 30);

/** Bumped each time plays reach the server (Stats refreshes). */
export const plays = $state({ saved: 0 });

class Listening {
  #s = null;

  /** A track starts playing (any play in progress ends). */
  begin(track, source, { playlistId = '', playlist = '' } = {}) {
    this.end();
    this.#s = {
      id: newId(),
      played_at: new Date().toISOString(),
      track_id: track.id,
      title: track.title ?? '',
      artist: track.artist ?? '',
      album: track.album ?? '',
      playlist_id: playlistId ?? '',
      playlist: playlistId ? playlist : '',
      duration: Number(track.duration) || 0,
      seconds: 0,
      bySource: {},
      source,
      lastT: null,
      lastWall: 0,
      kept: 0,
    };
  }

  /** The same track carries on from another source (the first one wouldn't play). → whether it's the same */
  carryOn(trackId, source) {
    if (this.#s?.track_id !== trackId) return false;
    this.#s.source = source;
    this.#s.lastT = null;
    return true;
  }

  /** The player's position: time heard grows by how far it moved since the last update, unless that's further than time passed (a seek). */
  tick(t, playing) {
    const s = this.#s;
    if (!s) return;
    const wall = performance.now();
    if (playing && s.lastT != null) {
      const moved = t - s.lastT;
      if (moved > 0 && moved <= (wall - s.lastWall) / 1000 + 2) {
        s.seconds += moved;
        s.bySource[s.source] = (s.bySource[s.source] ?? 0) + moved;
      }
    }
    s.lastT = playing ? t : null;
    s.lastWall = wall;
    if (s.seconds - s.kept >= 10) {
      s.kept = s.seconds;
      write(openKey, { ...this.#play(s), updated: Date.now() });
    }
  }

  /** The track stopped: another started, the player closed, the track ended, or the page is going away. */
  end({ leaving = false } = {}) {
    const s = this.#s;
    this.#s = null;
    write(openKey, null);
    if (s && counts(s)) {
      keep([this.#play(s)]);
      send({ leaving });
    }
  }

  #play(s) {
    // (From the source heard longest, when a track moved on to another.)
    const source = Object.entries(s.bySource).sort((a, b) => b[1] - a[1])[0]?.[0] ?? s.source;
    const { id, played_at, track_id, title, artist, album, playlist_id, playlist, duration } = s;
    return { id, played_at, seconds: Math.round(s.seconds), source, track_id, title, artist, album, playlist_id, playlist, duration };
  }
}

export const listening = new Listening();

/** Plays waiting for the server (newer copies of the same play replace older ones). */
function keep(list) {
  const pending = read(PENDING_KEY, []);
  for (const p of list) {
    const i = pending.findIndex((x) => x.id === p.id);
    if (i < 0) pending.push(p);
    else if (pending[i].seconds < p.seconds) pending[i] = p;
  }
  write(PENDING_KEY, pending.slice(-1000));
}

let sending = null;
/** Sends the waiting plays. (While the page goes away: a request that outlives it, recent plays only.) */
function send({ leaving = false } = {}) {
  const pending = read(PENDING_KEY, []);
  if (!pending.length) return;
  if (leaving) {
    // (Kept until the next visit confirms them: the answer to this one never arrives.)
    fetch('/api/plays', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', 'X-Playlister': '1' },
      body: JSON.stringify({ plays: pending.slice(-50) }),
    }).catch(() => {});
    return;
  }
  if (sending) return;
  sending = api('/plays', { method: 'POST', body: { plays: pending }, background: true })
    .then(() => {
      const sent = new Map(pending.map((p) => [p.id, p.seconds]));
      write(PENDING_KEY, read(PENDING_KEY, []).filter((p) => !(sent.get(p.id) >= p.seconds)));
      plays.saved++;
    })
    .catch(() => {}) // (tried again with the next play, or the next visit)
    .finally(() => (sending = null));
}

/**
 * At startup: plays other visits didn't finish sending, and ones still in progress when a tab
 * closed or crashed (untouched for a minute: a tab that's still playing keeps its own up to date).
 */
export function recoverPlays() {
  const found = [];
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
    for (const key of keys) {
      if (!key?.startsWith(OPEN_PREFIX) || key === openKey) continue;
      const p = read(key, null);
      if (p && Date.now() - (p.updated ?? 0) < 60_000) continue;
      localStorage.removeItem(key);
      if (p && counts(p)) found.push(p);
    }
  } catch {}
  if (found.length) keep(found);
  send();
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', () => listening.end({ leaving: true }));
