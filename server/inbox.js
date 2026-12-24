/**
 * The inbox: your Spotify playlist named "Playlister". Tracks you add to it there are checked
 * here once each: a track already in one of your playlists is noted as such; any other is a task
 * on the Home page, to put into a playlist (the inbox window suggests which). It only goes one
 * way: what's in that Spotify playlist ends up in Playlister, and taking tracks out of it there
 * changes nothing here.
 *
 * data/inbox.csv keeps every track seen, by Spotify id, and what became of it, so none is handled
 * twice:
 *   pending    to put into a playlist
 *   already    it was in one of your playlists already (when seen, or put there since)
 *   added      you put it into a playlist from the inbox (playlist_ids says which)
 *   dismissed  you chose not to
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseCsv, stringifyCsv } from './csv.js';
import { addGenres, genreFit, genreLabel } from './genres.js';
import { mainArtist } from './artistart.js';
import { spotifyTrackId } from './links.js';
import { norm } from './spotify.js';
import { fileSig, writeAtomic } from './util.js';

export const INBOX_COLUMNS = ['spotify_id', 'title', 'artist', 'album', 'duration', 'art', 'added_at', 'seen_at', 'status', 'track_id', 'playlist_ids', 'handled_at'];
export const STATUSES = ['pending', 'already', 'added', 'dismissed'];

export function createInboxStore(dataDir) {
  const file = path.join(dataDir, 'inbox.csv');
  let cache = null; // { sig, rows: Map spotify_id → row }
  let queue = Promise.resolve();

  async function load() {
    const sig = await fileSig(file);
    if (cache?.sig !== sig) {
      const [header, ...lines] = sig ? parseCsv(await fsp.readFile(file, 'utf8')) : [];
      const rows = new Map();
      for (const l of lines) {
        const r = Object.fromEntries((header ?? []).map((h, i) => [h.trim(), l[i] ?? '']));
        if (/^[0-9A-Za-z]{22}$/.test(r.spotify_id ?? '')) rows.set(r.spotify_id, { ...Object.fromEntries(INBOX_COLUMNS.map((c) => [c, r[c] ?? ''])), status: STATUSES.includes(r.status) ? r.status : 'pending' });
      }
      cache = { sig, rows };
    }
    return cache.rows;
  }

  /** Changes the rows (fn(rows) edits the Map, returns { changed, … }), one change at a time. */
  function change(fn) {
    const run = queue.then(async () => {
      const rows = await load();
      const result = await fn(rows);
      if (result?.changed) {
        await writeAtomic(file, stringifyCsv([INBOX_COLUMNS, ...[...rows.values()].map((r) => INBOX_COLUMNS.map((c) => r[c]))]));
        cache.sig = await fileSig(file);
      }
      return result;
    });
    queue = run.catch(() => {
      cache = null;
    });
    return run;
  }

  return { file, load, change, raw: () => fsp.readFile(file).catch(() => null) };
}

/** Finds Spotify tracks in the library: by Spotify id, else by title and first artist. */
export function libraryIndex(rows) {
  const bySid = new Map();
  const byName = new Map();
  for (const r of rows) {
    const sid = spotifyTrackId(r.spotify) || (/^[0-9A-Za-z]{22}$/.test(r.id) && r.origin === 'spotify' ? r.id : '');
    if (sid && !bySid.has(sid)) bySid.set(sid, r);
    const k = `${norm(r.title)}|${norm(mainArtist(r.artist))}`;
    if (!byName.has(k)) byName.set(k, r);
  }
  return (t) => bySid.get(t.spotify_id ?? t.id) ?? byName.get(`${norm(t.title)}|${norm(mainArtist(t.artist))}`) ?? null;
}

/**
 * Which playlist an inbox track should go to, from the library (leaving out the playlists in
 * `skip`, never suggested: catch-alls that hold a bit of everything):
 *   1. the playlist with the most tracks by its artist; when several have as many, the one whose
 *      genres fit the artist best (if that settles it);
 *   2. no playlist has that artist: the playlist whose genres fit the artist's best (genres.js);
 *   3. else none: you choose.
 * → (task) => { suggestion: { playlistId, why: 'artist' | 'genre', note } | null, options: [...] }
 * (options: other likely playlists, up to 4, for the picker).
 */
export function suggester({ rows, entries, lists, genres, skip = new Set() }) {
  const artistOf = new Map(rows.map((r) => [r.id, norm(mainArtist(r.artist))]));
  const names = new Map(lists.map((l) => [l.id, l.name]));
  const per = new Map(); // playlist id → { artists: Map(artist → count), mix, known }
  for (const e of entries) {
    if (!names.has(e.playlist_id) || skip.has(e.playlist_id)) continue;
    let p = per.get(e.playlist_id);
    if (!p) per.set(e.playlist_id, (p = { artists: new Map(), mix: {}, known: 0 }));
    const a = artistOf.get(e.track_id);
    if (!a) continue;
    p.artists.set(a, (p.artists.get(a) ?? 0) + 1);
    const g = genres.get(a);
    if (g && Object.keys(g).length) {
      addGenres(p.mix, g);
      p.known++;
    }
  }
  const fitOf = (mix, id) => {
    const p = per.get(id);
    return mix && p && p.known >= 3 ? genreFit(mix, p.mix) : 0;
  };
  const plural = (n, w) => `${n} ${n === 1 ? w : `${w}s`}`;

  return (task) => {
    const a = norm(mainArtist(task.artist));
    const who = mainArtist(task.artist);
    const mix = genres.get(a);
    const hasMix = mix && Object.keys(mix).length > 0;
    const byArtist = [...per].map(([id, p]) => ({ id, n: p.artists.get(a) ?? 0 })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n);
    const byGenre = hasMix
      ? [...per.keys()]
          .map((id) => ({ id, fit: fitOf(mix, id) }))
          .filter((x) => x.fit >= 0.6)
          .sort((x, y) => y.fit - x.fit)
      : [];
    const artistNote = (x) => `${plural(x.n, 'track')} by ${who}`;
    const genreNote = (x) => `${genreLabel(per.get(x.id).mix)}, like ${who}`;
    const options = [
      ...byArtist.slice(0, 4).map((x) => ({ playlistId: x.id, why: 'artist', note: artistNote(x) })),
      ...byGenre.filter((x) => !byArtist.some((b) => b.id === x.id)).slice(0, Math.max(0, 4 - Math.min(4, byArtist.length))).map((x) => ({ playlistId: x.id, why: 'genre', note: genreNote(x) })),
    ];

    let suggestion = null;
    if (byArtist.length) {
      const top = byArtist.filter((x) => x.n === byArtist[0].n);
      if (top.length === 1) suggestion = { playlistId: top[0].id, why: 'artist', note: artistNote(top[0]) };
      else if (hasMix) {
        const ranked = top.map((x) => ({ ...x, fit: fitOf(mix, x.id) })).sort((x, y) => y.fit - x.fit);
        if (ranked[0].fit > 0 && ranked[0].fit - ranked[1].fit >= 0.005) {
          suggestion = { playlistId: ranked[0].id, why: 'artist', note: `${artistNote(ranked[0])}, and its genres fit best` };
        }
      }
    } else if (byGenre.length && (byGenre.length === 1 || byGenre[0].fit - byGenre[1].fit >= 0.005)) {
      suggestion = { playlistId: byGenre[0].id, why: 'genre', note: genreNote(byGenre[0]) };
    }
    return { suggestion, options, genres: hasMix ? genreLabel(mix, 3) : '' };
  };
}
