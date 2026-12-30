/**
 * Sharing playlists as web pages (sharepage.js) put in a bucket (s3.js), for people who don't have
 * Playlister. Each shared playlist gets one page there, at an address that stays the same; local
 * files' covers go up beside them once (covers/, named by their content, used by any page). A page
 * is put up again when what it shows changed, once the library has been still for a minute (and
 * links aren't being checked or looked for: at most ten minutes late), so a run of changes is one
 * upload. With its updates off, a page keeps the playlist as it last showed it (its name, its
 * tracks and their order: `frozen`), but its tracks' links are kept working (link health's fixes
 * go up). It's taken down when you stop sharing it.
 *
 * What's shared where: data/shares.json ({ shares: { [playlistId]: { file, url, name, place,
 * sharedAt, updatedAt, hash, covers, auto, error, errorAt } } }), in backups too. `place` is the
 * storage, bucket and folder it went to: a page shared somewhere you no longer have set up isn't
 * updated (and can't be taken down from here).
 *
 * Created by library.js, which lends it what it knows: the storage settings, a playlist's tracks
 * with the links that work (pageData), local covers, and its change counter.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { albumOf, coverSrc } from '../src/lib/covers.js';
import { createStorage, StorageError } from './s3.js';
import { NOTES, renderSharePage } from './sharepage.js';
import { HttpError, isObject, writeAtomic } from './util.js';
import { spotifyTrackId, spotifyUrl, bandcampUrl } from './links.js';
import { soundcloudRef } from './soundcloud.js';
import { videoId, watchUrl } from './youtube.js';

const EVERY = 15_000; // (the library looked at, for changes)
const QUIET = 60_000; // (pages go up once it's been still this long…)
const AT_MOST = 10 * 60_000; // (…or this long after the first change, whatever else is going on)
const RETRY_AFTER = 10 * 60_000; // (a page that failed to go up is tried again)
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

const works = (status) => !status || status === 'ok';

/**
 * Where a track can be opened and played, from its links that work (those that don't, as checks
 * found: see health.js, are left out). A video its owner keeps on YouTube is a link, not played.
 * → { links: [{ source, url }], play: [...], note } (note: why there's nothing to open)
 */
export function shareLinks(r) {
  const links = [];
  const play = [];
  const sp = r.spotify && spotifyTrackId(r.spotify);
  if (sp && works(r.spotify_status)) {
    links.push({ source: 'spotify', url: spotifyUrl(sp) });
    play.push({ source: 'spotify', id: sp });
  }
  const yt = r.youtube && videoId(r.youtube);
  if (yt && (works(r.youtube_status) || r.youtube_status === 'NOT_EMBEDDABLE')) {
    links.push({ source: 'youtube', url: watchUrl(yt) });
    if (works(r.youtube_status)) play.push({ source: 'youtube', id: yt });
  }
  const sc = r.soundcloud && soundcloudRef(r.soundcloud);
  if (sc && sc.kind !== 'short' && (works(r.soundcloud_status) || r.soundcloud_status === 'NOT_EMBEDDABLE')) {
    links.push({ source: 'soundcloud', url: sc.url });
    if (sc.kind === 'track' && works(r.soundcloud_status)) play.push({ source: 'soundcloud', url: sc.url });
  }
  const bc = r.bandcamp && bandcampUrl(r.bandcamp);
  if (bc && works(r.bandcamp_status)) links.push({ source: 'bandcamp', url: bc });
  const note = links.length ? '' : r.spotify || r.youtube || r.soundcloud || r.bandcamp ? 'broken' : r.local ? 'local' : 'none';
  return { links, play, note };
}

/** A playlist's name for a file name: "Road Trip ’26!" → "road-trip-26". */
export function slugOf(name) {
  return (
    String(name ?? '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '') || 'playlist'
  );
}

/** A page's file name as pageFile makes it: what a restored share's must look like. */
const SAFE_PAGE = /^[a-z0-9-]{1,80}-[a-z0-9]{10}\.html$/;

/** A page's file name: its playlist's name, and enough at random that nobody guesses it. */
export function pageFile(name) {
  let random = '';
  while (random.length < 10) random += crypto.randomBytes(8).toString('base64url').replace(/[^a-z0-9]/gi, '').toLowerCase();
  return `${slugOf(name)}-${random.slice(0, 10)}.html`;
}

/**
 * @param {object} o
 * @param {string} o.dataDir
 * @param {() => Promise<object | null>} o.readStorage the storage settings (settings.json's shareStorage)
 * @param {(playlistId: string, frozen?: { name, description, ids } | null) => Promise<{ name, description, ids, tracks: object[] } | null>} o.pageData
 *   a playlist's tracks in order: { title, artist, album, duration, cover: { url } | { local: key } | null,
 *   links, play, note } (shareLinks), or null when there's no such playlist; with `frozen`, those
 *   tracks (as they are now) under that name
 * @param {(key: string) => Promise<{ file: string, type: string } | null>} o.localCover
 * @param {(playlistId: string, o: { report: (state: object) => void, stop: () => boolean }) => Promise<object>} o.findLinks
 *   looks for links for the playlist's tracks with nothing working online (library.js linkOffline)
 * @param {() => Promise<unknown>} o.version something that's another one when the library changed
 *   (anything in it: a playlist renamed or reordered as much as a track's links)
 * @param {() => boolean} [o.settling] links are being checked (or fixed) right now: pages wait
 */
export function createSharing({ dataDir, readStorage, pageData, localCover, version, findLinks = null, settling = () => false }) {
  const recordsFile = path.join(dataDir, 'shares.json');
  let records = {};
  const loaded = (async () => {
    try {
      const saved = JSON.parse(await fsp.readFile(recordsFile, 'utf8'));
      if (isObject(saved?.shares)) records = saved.shares;
    } catch {}
  })();
  const save = () => writeAtomic(recordsFile, JSON.stringify({ version: 1, shares: records }, null, 2) + '\n');

  // One upload at a time (a page and its covers; the updates in the background wait their turn).
  let chain = Promise.resolve();
  function one(fn) {
    const run = chain.then(fn);
    chain = run.catch(() => {});
    return run;
  }

  async function storage() {
    const raw = await readStorage();
    if (!raw) return null;
    try {
      return createStorage(raw);
    } catch {
      return null;
    }
  }

  // Local covers' names in the bucket: their content's (so a changed cover is a new file).
  const named = new Map(); // file → { sig, name }
  async function coverName(file, type) {
    const st = await fsp.stat(file).catch(() => null);
    if (!st) return null;
    const sig = `${st.size}:${st.mtimeMs}`;
    const seen = named.get(file);
    if (seen?.sig === sig) return seen.name;
    const data = await fsp.readFile(file).catch(() => null);
    if (!data) return null;
    const name = `${crypto.createHash('sha1').update(data).digest('hex').slice(0, 20)}.${EXT[type] ?? 'jpg'}`;
    named.set(file, { sig, name });
    return name;
  }

  /**
   * A playlist's page, for `mode`: 'bucket' (local covers beside it, in covers/), 'file' (local
   * covers inside it: to download) or 'preview' (from Playlister); `frozen`: as it last showed the
   * playlist (see pageData). → { page(updatedAt), hash, covers: [{ name, file, type }], data } or
   * null (no such playlist)
   */
  async function build(playlistId, mode, st = null, frozen = null) {
    const data = await pageData(playlistId, frozen);
    if (!data) return null;
    const covers = new Map(); // name → { name, file, type }
    const local = new Map(); // key → the page's address for it ('' when it has none)
    async function localUrl(key, size) {
      if (!local.has(key)) {
        const art = await localCover(key);
        let url = '';
        if (art) {
          if (mode === 'preview') url = `/api/art/${key}`;
          else if (mode === 'file') {
            const bytes = await fsp.readFile(art.file).catch(() => null);
            if (bytes) url = `data:${art.type};base64,${bytes.toString('base64')}`;
          } else {
            const name = await coverName(art.file, art.type);
            if (name) {
              covers.set(name, { name, file: art.file, type: art.type });
              url = `covers/${name}`;
            }
          }
        }
        local.set(key, url);
      }
      return { url: local.get(key), size };
    }
    const tracks = [];
    const albums = new Set();
    const mosaic = [];
    const thumbs = []; // (YouTube's, when there aren't 4 album covers)
    for (const t of data.tracks) {
      let row = null;
      let big = null;
      if (t.cover?.local) {
        const { url } = await localUrl(t.cover.local);
        row = big = url || null;
      } else if (t.cover?.url) {
        big = t.cover.url;
        row = coverSrc(t.cover.url, 40)?.src ?? t.cover.url;
      }
      if (big) {
        const album = albumOf(t);
        const key = album ?? big;
        if (!albums.has(key)) {
          albums.add(key);
          (big.includes('ytimg.com') ? thumbs : mosaic).push(big);
        }
      }
      tracks.push({ ...t, cover: row });
    }
    const art = [...mosaic, ...thumbs].slice(0, 4);
    // For link previews: a cover's own full address (a local one's, once it's in the bucket).
    const first = art[0] ?? null;
    const image = !first || first.startsWith('data:') || first.startsWith('/') ? null : first.startsWith('covers/') ? st?.url(first) ?? null : first;
    const page = (updatedAt, url = null) => renderSharePage({ name: data.name, description: data.description, tracks, mosaic: art, updatedAt, image, url });
    // (What the page says, without when it was put up: it's put up again only when that changes.)
    const hash = crypto.createHash('sha1').update(page('2000-01-01T00:00:00.000Z')).digest('hex');
    return { page, hash, covers: [...covers.values()], data };
  }

  /** Covers no page in `place` uses any more: deleted (they're only there for those pages). */
  async function sweepCovers(st, names) {
    const used = new Set(Object.values(records).filter((r) => r.place === st.place).flatMap((r) => r.covers ?? []));
    for (const name of new Set(names)) if (!used.has(name)) await st.remove(`covers/${name}`).catch(() => {});
  }

  const inWords = (err) => (err instanceof StorageError ? new HttpError(502, `Couldn’t put the page up: ${err.message}`) : err);

  /** The playlist as a page whose updates are off shows it (null: as it is now). */
  const frozenOf = (rec) => (rec?.auto === false && rec.frozen?.ids ? rec.frozen : null);

  /**
   * Puts (or puts again) a playlist's page up. `background` (an update nobody asked for just
   * now): a page whose updates are off keeps the playlist as it showed it (with its tracks' links
   * as they are now). → its record
   */
  async function publish(playlistId, { auto, background = false } = {}) {
    await loaded;
    const st = await storage();
    if (!st) throw new HttpError(409, 'Set up where shared pages go first (Settings → Sharing)');
    let rec = records[playlistId];
    const fresh = !rec || rec.place !== st.place;
    const frozen = background && !fresh ? frozenOf(rec) : null;
    const built = await build(playlistId, 'bucket', st, frozen);
    if (!built) throw new HttpError(404, 'There’s no such playlist');
    const file = fresh ? pageFile(built.data.name) : rec.file;
    const have = new Set(Object.values(records).filter((r) => r.place === st.place).flatMap((r) => r.covers ?? []));
    const updatedAt = new Date().toISOString();
    let url;
    try {
      for (const c of built.covers) {
        if (have.has(c.name)) continue;
        await st.put(`covers/${c.name}`, await fsp.readFile(c.file), { type: c.type, cache: 'public, max-age=31536000, immutable' });
      }
      url = await st.put(file, built.page(updatedAt, st.url(file)), { type: 'text/html; charset=utf-8', cache: 'public, max-age=60' });
    } catch (err) {
      if (rec && !fresh) {
        records[playlistId] = { ...rec, error: err.message, errorAt: new Date().toISOString() };
        await save();
      }
      throw inWords(err);
    }
    const before = fresh ? [] : (rec.covers ?? []);
    rec = {
      file,
      url,
      name: built.data.name,
      place: st.place,
      sharedAt: fresh ? updatedAt : rec.sharedAt,
      updatedAt,
      hash: built.hash,
      covers: built.covers.map((c) => c.name),
      auto: auto ?? (fresh ? true : rec.auto !== false),
      // What it shows of the playlist (kept, for when its updates are off).
      frozen: frozen ?? { name: built.data.name, description: built.data.description, ids: built.data.ids },
      error: null,
      errorAt: null,
    };
    records[playlistId] = rec;
    await save();
    await sweepCovers(st, before);
    return rec;
  }

  /** Takes a playlist's page down (or, with `forget`, forgets one that can't be: it stays up). */
  async function unpublish(playlistId, { forget = false } = {}) {
    await loaded;
    const rec = records[playlistId];
    if (!rec) return;
    const st = await storage();
    if (!st || st.place !== rec.place) {
      if (!forget) {
        throw new HttpError(409, `This page went to ${st ? 'storage that isn’t the one set up now' : 'storage that isn’t set up any more'}, so Playlister can’t take it down. Forget it anyway (it stays online)?`);
      }
    } else {
      try {
        await st.remove(rec.file);
      } catch (err) {
        throw inWords(err);
      }
    }
    delete records[playlistId];
    await save();
    if (st && st.place === rec.place) await sweepCovers(st, rec.covers ?? []);
  }

  /** What the page says about a record. */
  function recordView(rec, st) {
    if (!rec) return null;
    return {
      url: rec.url,
      name: rec.name,
      sharedAt: rec.sharedAt,
      updatedAt: rec.updatedAt,
      auto: rec.auto !== false,
      error: rec.error ? { message: rec.error, at: rec.errorAt } : null,
      here: Boolean(st && st.place === rec.place),
    };
  }

  // ── Links for tracks that aren't online ──────────────────────────────
  // Once a playlist is shared, its tracks with nothing working online get a link looked for
  // (findLinks); what's found is linked in the library, and the page put up again. For the Share
  // window: playlistId → { status: 'running' | 'done', total, done, found, stopped }.
  const linking = new Map();
  const cancelled = new Set();
  let closing = false;
  function startLinking(playlistId) {
    if (!findLinks || linking.get(playlistId)?.status === 'running') return linking.get(playlistId) ?? null;
    cancelled.delete(playlistId);
    linking.set(playlistId, { status: 'running', total: 0, done: 0, found: [], stopped: '' });
    findLinks(playlistId, {
      report: (state) => linking.set(playlistId, { status: 'running', ...state }),
      stop: () => closing || cancelled.has(playlistId),
    })
      .then(async (state) => {
        // (Done once the page has what was found: the Share window then says it's up to date.)
        if (!cancelled.has(playlistId)) await one(() => catchUp(playlistId)).catch(() => {});
        linking.set(playlistId, { status: 'done', ...state });
      })
      .catch((err) => linking.set(playlistId, { ...linking.get(playlistId), status: 'done', stopped: err?.message ?? 'It stopped' }));
    return linking.get(playlistId);
  }

  // ── Keeping shared pages up to date ──────────────────────────────────
  /**
   * Puts a page up again if what it shows changed since it was put up (updates turned back on,
   * links found, the library changed): as its playlist is now, or, its updates off, as it showed
   * it (with its tracks' links as they are now). Nothing to do: nothing sent.
   */
  async function catchUp(playlistId) {
    const rec = records[playlistId];
    const st = await storage();
    if (!rec || !st || rec.place !== st.place) return;
    const frozen = frozenOf(rec);
    if (rec.auto === false && !frozen) return; // (shared before pages kept what they showed: as it was)
    const built = await build(playlistId, 'bucket', st, frozen).catch(() => null);
    if (built && (built.hash !== rec.hash || rec.error)) await publish(playlistId, { background: true }).catch(() => {}); // (the record says what went wrong)
  }

  // A run of changes (a playlist's links being checked and fixed, its tracks moved about) is one
  // upload: pages go up once the library has been still for a minute and nothing's being checked
  // or looked for, or ten minutes after the first change at the latest.
  let seen = null;
  let changedAt = 0;
  let pendingSince = 0;
  let timer = null;
  const linkingNow = () => [...linking.values()].some((l) => l.status === 'running');
  async function tick() {
    await loaded;
    const ids = Object.keys(records);
    if (!ids.length) return;
    const now = await version();
    if (now !== seen) {
      seen = now;
      changedAt = Date.now();
      pendingSince ||= changedAt;
    }
    const settled = pendingSince && Date.now() - changedAt >= QUIET && !settling() && !linkingNow();
    const due = settled || (pendingSince && Date.now() - pendingSince >= AT_MOST);
    if (due) pendingSince = 0;
    for (const id of ids) {
      const rec = records[id];
      const retry = rec?.error && Date.now() - Date.parse(rec.errorAt) > RETRY_AFTER;
      if (rec && (due || retry)) await catchUp(id);
    }
  }

  return {
    loaded,
    /** Looks at shared pages now and then (see tick), until stop(). */
    start() {
      if (timer) return;
      timer = setInterval(() => one(tick).catch(() => {}), EVERY);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = null;
      closing = true; // (a link search under way stops after its track)
    },
    /** For the Share window: the playlist's page (if shared), whether it's up to date, what's in it. */
    async view(playlistId) {
      await loaded;
      const st = await storage();
      const built = await build(playlistId, 'bucket', st);
      if (!built) throw new HttpError(404, 'There’s no such playlist');
      const rec = records[playlistId];
      const tracks = built.data.tracks;
      return {
        storage: Boolean(st),
        // (current: the page shows the playlist as it is now.)
        share: rec ? { ...recordView(rec, st), current: rec.hash === built.hash } : null,
        // Links looked for, for the tracks not online (once it's shared): how it's going, what's found.
        linking: linking.get(playlistId) ?? null,
        counts: {
          tracks: tracks.length,
          playable: tracks.filter((t) => t.play.length).length,
          linked: tracks.filter((t) => t.links.length).length,
          local: tracks.filter((t) => !t.links.length && t.note === 'local').length,
          broken: tracks.filter((t) => !t.links.length && t.note === 'broken').length,
          none: tracks.filter((t) => !t.links.length && t.note === 'none').length,
        },
        notes: NOTES,
      };
    },
    share: (playlistId, opts) =>
      one(async () => {
        const first = !records[playlistId];
        const rec = await publish(playlistId, opts);
        if (first) startLinking(playlistId); // (in the background: the page is up meanwhile)
        return rec;
      }).then(async (rec) => recordView(rec, await storage())),
    unshare: (playlistId, opts) => {
      cancelled.add(playlistId);
      return one(() => unpublish(playlistId, opts));
    },
    /** Looks again for links for a shared playlist's tracks that aren't online. */
    async findLinks(playlistId) {
      await loaded;
      if (!records[playlistId]) throw new HttpError(409, 'Share the playlist first');
      return startLinking(playlistId);
    },
    /** Whether a page is put up again when its playlist changes. */
    async setAuto(playlistId, auto) {
      await loaded;
      const rec = records[playlistId];
      if (!rec) throw new HttpError(404, 'That playlist isn’t shared');
      records[playlistId] = { ...rec, auto: Boolean(auto) };
      await save();
      // (Turned back on: what changed meanwhile goes up now, not at the playlist's next change.)
      if (auto) one(() => catchUp(playlistId)).catch(() => {});
      return recordView(records[playlistId], await storage());
    },
    /** A playlist's page as a file: to look at here ('preview') or download ('file'). */
    async pageHtml(playlistId, mode) {
      const built = await build(playlistId, mode);
      if (!built) throw new HttpError(404, 'There’s no such playlist');
      return { html: built.page(new Date().toISOString()), name: `${slugOf(built.data.name)}.html` };
    },
    /** Every shared page, for Settings (`gone`: its playlist was deleted). */
    async list(exists) {
      await loaded;
      const st = await storage();
      return Object.entries(records)
        .map(([id, rec]) => ({ id, ...recordView(rec, st), gone: !exists(id) }))
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    },
    /** The playlists shared, for the page: { [playlistId]: url } */
    urls: () => Object.fromEntries(Object.entries(records).map(([id, r]) => [id, r.url])),
    /** For backups: the records as they're saved (null when there are none). */
    async raw() {
      await loaded;
      return Object.keys(records).length ? JSON.stringify({ version: 1, shares: records }, null, 2) + '\n' : null;
    },
    /** A restore: the backup's records (`merge`: with those not in it kept). */
    async restore(json, { merge = false } = {}) {
      await loaded;
      // (Only pages named as Playlister names them: a backup someone else made could name one
      // "../../other-bucket/file", which publishing or unsharing would then overwrite or delete.)
      const theirs = Object.fromEntries(
        Object.entries(isObject(json?.shares) ? json.shares : {}).filter(([, rec]) => isObject(rec) && SAFE_PAGE.test(String(rec.file ?? ''))),
      );
      records = merge ? { ...records, ...theirs } : theirs;
      await save();
    },
    _: { build, tick: () => one(tick) },
  };
}
