/**
 * Link health: whether tracks' links still play, looked at again now and then, and what's done
 * about one that stops.
 *
 * A link is checked (the service asked here: a browser can fail to play something for its own
 * reasons):
 * - when it doesn't play: at once, then a replacement is looked for while the track plays from
 *   another source;
 * - when a track plays: its other links, so they're known to work by the time they're needed;
 * - a whole playlist's, when you ask (⋯ → Check links);
 * - a few tracks at a time in the background, every half hour, those checked longest ago first.
 * Each link at most once a day; once a week for one that stopped working and has no replacement
 * yet, or that was already known not to play here (a link that just didn't play: at once, and then
 * not again for ten minutes).
 *
 * A link that stops working is logged (data/link-health.csv, listed on Home) and a replacement is
 * looked for: another copy of the song in the library first, then a search of the source (clear
 * matches only, and only one that plays here; Spotify's search needs the API key, and SoundCloud
 * has none Playlister can use) or, for a local file, the music folder. A link already known not to
 * play here (a Spotify track that isn't available in your country, say) isn't news: it's checked
 * weekly, in case it plays again, but not logged.
 *
 * When a check is last made of each link: .cache/link-checks.json,
 * { checks: { "<track id>|<source>": [link key, unix seconds, 1 (plays) | 0] } }.
 *
 * Backup YouTube links (opt-in, Settings → Playback): a track that plays from one source only (or
 * none) gets a YouTube link too, so it still plays if that source stops. One track every half hour
 * (about 48 a day), those with nothing to play first, then the ones you play most, then the rest
 * of your playlists; a clear match that plays here is linked, an unsure one remembered for
 * Auto-link YouTube's review. Which tracks were tried, and what it added: .cache/backup-links.json,
 * { tried: { "<track id>": [artist|title, unix seconds, added | unsure | none | removed] },
 *   added: { "<track id>": video id } }.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseCsv, stringifyCsv } from './csv.js';
import { HttpError, isObject, sleep, writeAtomic } from './util.js';
import { labelOf } from './limits.js';
import { bandcampCheck, bandcampUrl, spotifyAvailability, spotifyTrackId, spotifyUrl } from './links.js';
import { videoId, watchUrl, youtubeEmbeddable } from './youtube.js';
import { soundcloudCheck, soundcloudUrl } from './soundcloud.js';

export const HEALTH_SOURCES = ['spotify', 'youtube', 'bandcamp', 'soundcloud', 'local'];
/** The track column that says whether a source's link plays here (a local file's is worked out as the library loads). */
export const STATUS_COLUMN = { spotify: 'spotify_status', youtube: 'youtube_status', bandcamp: 'bandcamp_status', soundcloud: 'soundcloud_status' };
/**
 * link-health.csv: one row per link that stopped working. `how` is how it was put right ('' while
 * it isn't): copy (another copy of the song had one), search (found searching the source), folder
 * (the file, elsewhere in the music folder), you (you linked another, or removed it), back (it plays
 * again). `cleared_at`: you took it off the list (it's still looked after).
 */
export const LOG_COLUMNS = ['id', 'track_id', 'source', 'link', 'problem', 'found_at', 'checked_at', 'replacement', 'replaced_at', 'how', 'cleared_at'];

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const AGAIN_AFTER_FAILURE = 10 * MIN;
const UNANSWERED_WAIT = HOUR; // (a link whose service didn't answer: not asked again for an hour)
const SWEEP_FIRST = 10 * MIN;
const SWEEP_EVERY = 30 * MIN;
const SWEEP_TRACKS = 4;
const BURST = 6; // links of one source in a row newly found not playing: something's off (see suspicious)
const BURST_PAUSE = 30 * MIN;
const KEEP_FIXED = 90 * DAY; // put-right entries leave the list after this
const BACKUP_RETRY = 90 * DAY; // a backup search that found nothing clear: tried again after this

const iso = (ms = Date.now()) => new Date(ms).toISOString();
const when = (s) => Date.parse(s) || 0;

/**
 * Asks a source whether a track's link plays here: 'ok', why not (NOT_FOUND, NOT_EMBEDDABLE,
 * COUNTRY_RESTRICTED, NO_STREAM, MISSING…) or null when it can't tell. Throws when a service asked
 * Playlister to slow down (a 429).
 */
async function ask(source, row, localCheck) {
  try {
    if (source === 'spotify') {
      const id = spotifyTrackId(row.spotify);
      if (!id) return null;
      const a = await spotifyAvailability(id);
      return a.playable ? 'ok' : a.reason || 'UNAVAILABLE';
    }
    if (source === 'youtube') return await youtubeEmbeddable(videoId(row.youtube));
    if (source === 'soundcloud') {
      const url = soundcloudUrl(row.soundcloud);
      return url ? (await soundcloudCheck(url)).status : null;
    }
    if (source === 'bandcamp') return await bandcampCheck(row.bandcamp);
    if (source === 'local') return await localCheck(row.local);
  } catch (err) {
    if (err.status === 429) throw err;
  }
  return null;
}

/**
 * @param {object} deps what the library lends:
 *   db, dataDir, linkKey(source, value), saveStatus(id, source, link, status),
 *   replaceLink(id, source, before, after, status) → saved?, localCheck(value), findLocal(row, avoid),
 *   twins(row) → other copies of the song (a promise), isUnlinked(row, source, value),
 *   withoutUnlinked(verdict, row, source), searchers, spotifyCreds(), remember(source, track, verdict),
 *   priority() → the ids of tracks checked first in the background (a promise: shared playlists'),
 *   userJob() → the auto-link job ({ source, status }) or null,
 *   backupOn() → backup YouTube links wanted, backupCandidates() → tracks that could use one (best
 *   first), needsBackup(row) → whether a track still could
 */
export function createHealth(deps) {
  const { db, dataDir, linkKey } = deps;
  const logFile = path.join(dataDir, 'link-health.csv');
  const checksFile = path.join(dataDir, '.cache', 'link-checks.json');
  const backupFile = path.join(dataDir, '.cache', 'backup-links.json');
  let backups = { tried: {}, added: {} };
  /** @type {Record<string, string>[]} */
  let log = [];
  /** `${trackId}|${source}` → { k: link key, at: ms, ok } */
  let checks = new Map();
  const unanswered = new Map(); // `${trackId}|${source}` → when its service last didn't answer
  let replacing = new Set(); // log entries whose replacement is still to be looked for (kept over a restart)
  const ready = load();

  async function load() {
    log = parseLog(await fsp.readFile(logFile, 'utf8').catch(() => ''));
    const saved = await fsp.readFile(checksFile, 'utf8').then(JSON.parse, () => null);
    checks = new Map();
    for (const [key, v] of Object.entries(isObject(saved?.checks) ? saved.checks : {})) {
      if (Array.isArray(v) && v.length >= 3) checks.set(key, { k: String(v[0]), at: Number(v[1]) * 1000, ok: v[2] === 1 });
    }
    replacing = new Set((Array.isArray(saved?.replacing) ? saved.replacing : []).filter((id) => log.some((e) => e.id === id && !e.how)));
    const b = await fsp.readFile(backupFile, 'utf8').then(JSON.parse, () => null);
    backups = { tried: isObject(b?.tried) ? b.tried : {}, added: isObject(b?.added) ? b.added : {} };
  }
  const saveBackups = () => writeAtomic(backupFile, JSON.stringify(backups)).catch(() => {});

  function parseLog(text) {
    const [header, ...rows] = text ? parseCsv(text) : [];
    if (!header) return [];
    const col = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
    return rows
      .map((r) => Object.fromEntries(LOG_COLUMNS.map((c) => [c, col[c] == null ? '' : String(r[col[c]] ?? '').trim()])))
      .filter((e) => e.id && e.track_id && HEALTH_SOURCES.includes(e.source));
  }
  const logText = () => stringifyCsv([LOG_COLUMNS, ...log.map((e) => LOG_COLUMNS.map((c) => e[c] ?? ''))]);

  // Saves happen one at a time; a change while one is under way is saved right after it.
  let saving = Promise.resolve();
  let logDirty = false;
  function saveLog() {
    logDirty = true;
    saving = saving.then(async () => {
      if (!logDirty) return;
      logDirty = false;
      const now = Date.now();
      log = log.filter((e) => !e.how || now - when(e.replaced_at) < KEEP_FIXED);
      await writeAtomic(logFile, logText()).catch(() => {});
    });
    return saving;
  }
  let checksTimer = null;
  let checksSavedAt = 0;
  /** Check times are saved at most every 20 s (a playlist check makes several a second). */
  function saveChecksSoon() {
    if (checksTimer) return;
    checksTimer = setTimeout(saveChecks, Math.max(1000, 20_000 - (Date.now() - checksSavedAt)));
    checksTimer.unref?.();
  }
  async function saveChecks() {
    clearTimeout(checksTimer);
    checksTimer = null;
    checksSavedAt = Date.now();
    const data = await db.load().catch(() => null);
    const ids = data ? new Set(data.tracks.rows.map((r) => r.id)) : null;
    const out = {};
    for (const [key, c] of checks) {
      if (ids && !ids.has(key.slice(0, key.lastIndexOf('|')))) continue; // (a track that's been deleted)
      out[key] = [c.k, Math.round(c.at / 1000), c.ok ? 1 : 0];
    }
    await writeAtomic(checksFile, JSON.stringify({ checks: out, replacing: [...replacing] })).catch(() => {});
  }

  const keyOfEntry = (e) => linkKey(e.source, e.link);
  /** The log's entry for a link that stopped working and hasn't been put right. */
  const openEntry = (trackId, source, k) => log.find((e) => e.track_id === trackId && e.source === source && !e.how && keyOfEntry(e) === k);
  function resolve(e, how, replacement = '', at = Date.now()) {
    Object.assign(e, { how, replacement, replaced_at: iso(at) });
  }

  /** Already known not to play here (before this check): its status says so, or (a file) the last check did. */
  function knownBad(row, source, k) {
    const col = STATUS_COLUMN[source];
    if (col) return Boolean(row[col]) && row[col] !== 'ok';
    const c = checks.get(`${row.id}|${source}`);
    return Boolean(c && c.k === k && !c.ok);
  }

  /** Whether a track's `source` link is due a check (see the top). */
  function due(row, source, now = Date.now()) {
    const k = row[source] ? linkKey(source, row[source]) : '';
    if (!k) return false;
    if (now - (unanswered.get(`${row.id}|${source}`) ?? 0) < UNANSWERED_WAIT) return false;
    const entry = openEntry(row.id, source, k);
    if (entry) return now - when(entry.checked_at || entry.found_at) >= WEEK;
    const c = checks.get(`${row.id}|${source}`);
    if (!c || c.k !== k) return true;
    return now - c.at >= (knownBad(row, source, k) ? WEEK : DAY);
  }

  // ── Services that asked to slow down, and runs of bad news ────────────
  const holds = {}; // source → { until, why: 'limit' | 'burst', service }
  const held = (source) => (holds[source]?.until ?? 0) > Date.now();
  function holdOff(source, ms, why, service = source) {
    holds[source] = { until: Date.now() + ms, why, service: labelOf(service) };
  }
  const streak = {}; // source → links newly found not playing, in a row
  /**
   * A run of links of one source newly found not playing, with none playing in between: likelier
   * the service turning Playlister away (or a music folder that isn't all there) than that many
   * links gone at once. That answer isn't believed, and that source's checks wait half an hour.
   */
  function suspicious(source) {
    streak[source] = (streak[source] ?? 0) + 1;
    if (streak[source] < BURST) return false;
    streak[source] = 0;
    holdOff(source, BURST_PAUSE, 'burst');
    return true;
  }

  // ── Checking one link ──────────────────────────────────────────────────
  /**
   * Asks the source about a track's link and saves the answer (its status, the log). One that
   * stopped working gets a replacement looked for, next. → { status, logged } (status null: no
   * answer; 'later': not believed, see suspicious)
   */
  async function checkLink(row, source, job = null) {
    const link = row[source];
    const k = linkKey(source, link);
    const key = `${row.id}|${source}`;
    const wasBad = knownBad(row, source, k);
    const status = await ask(source, row, deps.localCheck);
    if (!status) {
      unanswered.set(key, Date.now());
      return { status: null };
    }
    unanswered.delete(key);
    let entry = openEntry(row.id, source, k);
    if (status === 'ok') streak[source] = 0;
    else if (!wasBad && !entry && suspicious(source)) return { status: 'later' };
    const now = Date.now();
    checks.set(key, { k, at: now, ok: status === 'ok' });
    saveChecksSoon();
    await deps.saveStatus(row.id, source, link, status);
    if (status === 'ok') {
      if (entry) {
        resolve(entry, 'back', '', now);
        saveLog();
      }
      return { status };
    }
    if (!entry && wasBad) return { status }; // (known not to play here: not news)
    entry ??= openEntry(row.id, source, k); // (logged meanwhile by another check of the same link)
    if (!entry) {
      entry = Object.fromEntries(LOG_COLUMNS.map((c) => [c, '']));
      Object.assign(entry, { id: crypto.randomBytes(5).toString('hex'), track_id: row.id, source, link, found_at: iso(now) });
      log.push(entry);
    }
    Object.assign(entry, { problem: status, checked_at: iso(now) });
    saveLog();
    if (job) job.pending++;
    replacing.add(entry.id);
    saveChecksSoon();
    enqueue([{ kind: 'replace', trackId: row.id, source, entryId: entry.id, job }], { first: true });
    return { status, logged: true };
  }

  // ── Finding a replacement ──────────────────────────────────────────────
  /** A search candidate's link. */
  const linkOf = (source, c) => (source === 'youtube' ? watchUrl(c.id) : source === 'bandcamp' ? bandcampUrl(c.id) : spotifyUrl(c.id));

  /**
   * Another link for a track's `source` that plays here (never one in `avoid`: the links of it
   * that stopped working). → { found: { value, how } | null, searched }
   */
  async function findReplacement(row, source, avoid) {
    // 1. Another copy of the song in the library.
    for (const o of await deps.twins(row)) {
      const value = o[source];
      const k = value ? linkKey(source, value) : '';
      if (!k || avoid.has(k) || deps.isUnlinked(row, source, value)) continue;
      const col = STATUS_COLUMN[source];
      if (col && o[col] && o[col] !== 'ok') continue;
      if ((await ask(source, o, deps.localCheck)) === 'ok') return { found: { value, how: 'copy' }, searched: false };
    }
    // 2. The music folder, for a file that's moved.
    if (source === 'local') {
      const rel = await deps.findLocal(row, avoid);
      return { found: rel ? { value: rel, how: 'folder' } : null, searched: false };
    }
    // 3. A search of the source: a clear match only, that plays here.
    const searcher = deps.searchers[source];
    if (!searcher) return { found: null, searched: false }; // (SoundCloud: nothing Playlister can search with)
    const creds = source === 'spotify' ? await deps.spotifyCreds() : null;
    if (source === 'spotify' && !creds) return { found: null, searched: false };
    const t = {
      id: row.id,
      title: row.title,
      artist: row.artist,
      album: row.album,
      duration: row.duration,
      spotify: row.spotify,
      spotify_status: row.spotify_status,
      youtube: row.youtube,
      youtube_status: row.youtube_status,
      unlinked: row.unlinked,
    };
    if (!t.title) return { found: null, searched: false };
    let verdict = await searcher.find(t, creds, new Map());
    if (verdict.kind !== 'skip') deps.remember(source, t, verdict);
    verdict = deps.withoutUnlinked(verdict, row, source);
    const top = verdict.kind === 'clear' ? verdict.candidates?.[0] : null;
    const value = top ? linkOf(source, top) : '';
    if (!value || avoid.has(linkKey(source, value))) return { found: null, searched: true };
    const plays = source === 'spotify' ? top.playable === true : (await ask(source, { [source]: value }, deps.localCheck)) === 'ok';
    return { found: plays ? { value, how: 'search' } : null, searched: true };
  }

  // ── The queue: one link at a time, gently ──────────────────────────────
  /** Items: { kind: 'check' | 'replace', trackId, source, why?, job?, entryId?, force? } */
  const queue = [];
  const queued = new Map(); // kind|track|source → item
  const itemKey = (i) => `${i.kind}|${i.trackId}|${i.source}`;
  let working = false;
  let stopped = false;
  let wakeTimer = null;

  function enqueue(items, { first = false } = {}) {
    const fresh = [];
    for (const i of items) {
      const there = queued.get(itemKey(i));
      if (!there) {
        queued.set(itemKey(i), i);
        fresh.push(i);
        continue;
      }
      if (i.force) there.force = true;
      if (!i.job || there.job === i.job) continue;
      if (!there.job) there.job = i.job; // (already coming: it counts for the job)
      else if (i.kind === 'replace') {
        i.job.pending--; // (being looked for already, for another check)
        settle(i.job);
      } else finish(i, null);
    }
    if (first) queue.unshift(...fresh);
    else queue.push(...fresh);
    if (fresh.length) work();
  }

  /** The next item that can go now (its service isn't waiting; no auto-link of yours is searching it). */
  function nextIndex() {
    const own = deps.userJob();
    return queue.findIndex(
      (i) => !held(i.source) && !(i.kind !== 'check' && own?.status === 'running' && own.source === i.source),
    );
  }

  async function work() {
    if (working || stopped) return;
    working = true;
    clearTimeout(wakeTimer);
    try {
      await ready;
      while (queue.length && !stopped) {
        const at = nextIndex();
        if (at < 0) break; // (only items that have to wait: see below)
        const [i] = queue.splice(at, 1);
        queued.delete(itemKey(i));
        let pause = 0;
        try {
          pause = i.kind === 'check' ? await checkItem(i) : i.kind === 'backup' ? await backupItem(i) : await replaceItem(i);
        } catch (err) {
          if (err.status === 429) {
            // A service asked to slow down: this one again when it says (everything of that source waits).
            holdOff(i.source, Math.max(MIN, err.retryAfter || MIN), 'limit', err.service ?? i.source);
            queued.set(itemKey(i), i);
            queue.unshift(i);
            continue;
          }
          if (i.kind === 'check' || i.kind === 'backup') finish(i, null);
          else if (i.job) {
            // (A replacement that failed, say a save that didn't go through: no longer pending, or the
            // job would wait for it for good, and every other check with it.)
            i.job.pending--;
            settle(i.job);
          }
        }
        if (pause) await sleep(pause);
      }
    } finally {
      working = false;
    }
    // Items waiting on a service: carry on when the first wait is over.
    if (queue.length && !stopped) {
      const until = Math.min(...queue.map((i) => (held(i.source) ? holds[i.source].until : Date.now() + 5000)));
      wakeTimer = setTimeout(work, Math.max(1000, until - Date.now() + 500));
      wakeTimer.unref?.();
    }
  }

  const pace = (source) => (source === 'local' ? 50 : source === 'spotify' ? 700 : 400) + Math.random() * 300;
  async function rowOf(id) {
    return (await db.load())?.tracks.rows.find((r) => r.id === id) ?? null;
  }

  async function checkItem(i) {
    const row = await rowOf(i.trackId);
    if (!row || !row[i.source]) return finish(i, 'gone'), 0;
    if (!i.force && !due(row, i.source)) return finish(i, 'recent'), 0;
    const r = await checkLink(row, i.source, i.job);
    if (r.status === 'later') {
      queued.set(itemKey(i), i);
      queue.push(i); // (after the pause)
      return 0;
    }
    finish(i, r.status, r.logged);
    return pace(i.source);
  }

  async function replaceItem(i) {
    const done = () => {
      if (i.job) i.job.pending--;
      settle(i.job);
      if (replacing.delete(i.entryId)) saveChecksSoon();
    };
    const entry = log.find((e) => e.id === i.entryId);
    const row = await rowOf(i.trackId);
    if (!entry || entry.how || !row) return done(), 0;
    if (linkKey(i.source, row[i.source]) !== keyOfEntry(entry)) {
      reconcile(entry, row);
      saveLog();
      return done(), 0;
    }
    const avoid = new Set(log.filter((e) => e.track_id === row.id && e.source === i.source).map(keyOfEntry));
    let result;
    try {
      result = await findReplacement(row, i.source, avoid);
    } catch (err) {
      if (err.status === 429) throw err; // (again later)
      return done(), 0;
    }
    const { found, searched } = result;
    if (found && (await deps.replaceLink(row.id, i.source, row[i.source], found.value, 'ok'))) {
      resolve(entry, found.how, found.value);
      checks.set(`${row.id}|${i.source}`, { k: linkKey(i.source, found.value), at: Date.now(), ok: true });
      saveChecksSoon();
      saveLog();
      if (i.job) i.job.replaced++;
    }
    done();
    return searched ? (deps.searchers[i.source]?.pause() ?? 500) : pace(i.source);
  }

  /** A link changed since it was logged (by you, or other linking): the entry says what it is now. */
  function reconcile(e, row) {
    if (e.how || !row || linkKey(e.source, row[e.source]) === keyOfEntry(e)) return false;
    resolve(e, 'you', row[e.source] ?? '');
    return true;
  }

  // ── A playlist's links, when you ask ───────────────────────────────────
  let job = null;
  /** A checked item: the job's counts (verdict: 'ok', a problem, null for no answer, 'gone'/'recent'). */
  function finish(i, verdict, logged = false) {
    const j = i.job;
    if (!j) return;
    j.done++;
    if (verdict === 'recent') j.recent++;
    else if (verdict === 'ok') j.ok++;
    else if (verdict === null) j.unknown++;
    else if (verdict !== 'gone') {
      if (logged) j.broken++;
      else j.blocked++;
    }
    settle(j);
  }
  function settle(j) {
    if (j && j.status === 'running' && j.done >= j.total && j.pending <= 0) {
      j.status = 'done';
      j.endedAt = Date.now();
    }
  }
  const jobView = () => {
    if (!job) return null;
    const { cancel, ...view } = job;
    void cancel;
    const waits = job.status === 'running' ? queue.filter((i) => i.job === job && held(i.source)).map((i) => holds[i.source]) : [];
    const wait = waits.sort((a, b) => b.until - a.until)[0];
    return { ...view, waiting: wait ? { service: wait.service, why: wait.why, seconds: Math.ceil((wait.until - Date.now()) / 1000) } : null };
  };

  /** Checks every link of a playlist's tracks that's due a check: { playlistId } → the job. */
  async function checkPlaylist(input) {
    await ready;
    if (job?.status === 'running') throw new HttpError(409, `Already checking the links of ${job.label}`);
    const data = await db.load();
    if (!data) throw new HttpError(409, 'Set up your library first');
    const list = data.playlists.rows.find((p) => p.id === String(input?.playlistId ?? ''));
    if (!list) throw new HttpError(404, 'Playlist not found');
    const ids = new Set(data.entries.rows.filter((e) => e.playlist_id === list.id).map((e) => e.track_id));
    const rows = data.tracks.rows.filter((r) => ids.has(r.id));
    job = {
      id: crypto.randomUUID(),
      playlistId: list.id,
      label: `“${list.name}”`,
      tracks: rows.length,
      links: 0,
      total: 0,
      done: 0,
      pending: 0, // replacements still being looked for
      recent: 0, // checked lately: not again yet
      ok: 0,
      broken: 0, // stopped working (logged)
      blocked: 0, // already known not to play here
      replaced: 0,
      unknown: 0, // the service didn't answer
      status: 'running',
      startedAt: Date.now(),
      endedAt: 0,
      cancel: false,
    };
    const items = [];
    for (const r of rows) {
      for (const s of HEALTH_SOURCES) {
        if (!r[s] || !linkKey(s, r[s])) continue;
        job.links++;
        if (due(r, s)) items.push({ kind: 'check', trackId: r.id, source: s, why: 'playlist', job });
        else job.recent++;
      }
    }
    job.total = items.length + job.recent;
    job.done = job.recent;
    settle(job);
    enqueue(items);
    return jobView();
  }

  function cancelJob() {
    if (job?.status !== 'running') return jobView();
    for (let n = queue.length - 1; n >= 0; n--) {
      if (queue[n].job !== job) continue;
      queued.delete(itemKey(queue[n]));
      queue.splice(n, 1);
    }
    job.status = 'cancelled';
    job.endedAt = Date.now();
    return jobView();
  }

  // ── A track played (or didn't) ─────────────────────────────────────────
  /**
   * The page played a track's link ({ id, source, ok: true }) or couldn't ({ ok: false }). Played:
   * it works (noted), and the track's other links are checked if they're due. Didn't: the source is
   * asked now (a replacement is looked for if it's gone), and the other links too. → { status }
   */
  async function played(input) {
    await ready;
    const id = String(input?.id ?? '');
    const source = String(input?.source ?? '');
    if (!id || !HEALTH_SOURCES.includes(source)) throw new HttpError(400, 'Expected { id, source, ok }');
    const row = await rowOf(id);
    const k = row?.[source] ? linkKey(source, row[source]) : '';
    if (!k) return { status: null };
    const others = () =>
      enqueue(HEALTH_SOURCES.filter((s) => s !== source && due(row, s)).map((s) => ({ kind: 'check', trackId: id, source: s, why: 'played' })));
    const key = `${id}|${source}`;
    if (input.ok === true) {
      checks.set(key, { k, at: Date.now(), ok: true });
      saveChecksSoon();
      if (STATUS_COLUMN[source] && row[STATUS_COLUMN[source]] !== 'ok') await deps.saveStatus(id, source, row[source], 'ok');
      const entry = openEntry(id, source, k);
      if (entry) {
        resolve(entry, 'back');
        saveLog();
      }
      others();
      return { status: 'ok' };
    }
    others();
    // Asked lately (a track that fails twice in a row, a page reloaded): that answer stands.
    const c = checks.get(key);
    if (c && c.k === k && Date.now() - c.at < AGAIN_AFTER_FAILURE) return { status: c.ok ? 'ok' : (row[STATUS_COLUMN[source]] ?? '') || 'MISSING' };
    if (held(source)) return { status: null };
    try {
      const { status } = await checkLink(row, source);
      return { status: status === 'later' ? null : status };
    } catch (err) {
      if (err.status !== 429) throw err;
      holdOff(source, Math.max(MIN, err.retryAfter || MIN), 'limit', err.service ?? source);
      enqueue([{ kind: 'check', trackId: id, source, why: 'failed', force: true }]);
      return { status: null };
    }
  }

  /** Asks about a track's link now, whatever the day or week says ("Check again"). → { status } (null: no answer) */
  async function checkNow(id, source) {
    await ready;
    const row = await rowOf(String(id ?? ''));
    if (!row?.[source] || !linkKey(source, row[source])) return { status: null };
    unanswered.delete(`${row.id}|${source}`);
    streak[source] = 0; // (you asked: the answer counts)
    const { status } = await checkLink(row, source);
    return { status: status === 'later' ? null : status };
  }

  // ── Backup YouTube links (opt-in) ──────────────────────────────────────
  const detailsKey = (r) => `${String(r.artist ?? '').trim().toLowerCase()}|${String(r.title ?? '').trim().toLowerCase()}`;
  /** Tried already: added or removed (never again), or nothing clear found lately (its details unchanged). */
  function backupTried(r, now = Date.now()) {
    const t = backups.tried[r.id];
    if (!Array.isArray(t) || t[0] !== detailsKey(r)) return false;
    return t[2] === 'added' || t[2] === 'removed' || now - Number(t[1]) * 1000 < BACKUP_RETRY;
  }
  async function nextBackup() {
    for (const r of await deps.backupCandidates()) if (!backupTried(r) && !queued.has(`backup|${r.id}|youtube`)) return r;
    return null;
  }

  /** Looks for a track's backup on YouTube: a clear match that plays here is linked. */
  async function backupItem(i) {
    const row = await rowOf(i.trackId);
    if (!row || !(await deps.needsBackup(row))) return 0;
    const t = {
      id: row.id,
      title: row.title,
      artist: row.artist,
      album: row.album,
      duration: row.duration,
      spotify: row.spotify,
      youtube: row.youtube,
      youtube_status: row.youtube_status,
      unlinked: row.unlinked,
    };
    let verdict = await deps.searchers.youtube.find(t); // (a 429 waits, then this one again: see work)
    deps.remember('youtube', t, verdict); // (an unsure one waits for Auto-link YouTube's review)
    verdict = deps.withoutUnlinked(verdict, row, 'youtube');
    const top = verdict.kind === 'clear' ? verdict.candidates?.[0] : null;
    let result = verdict.kind === 'none' || !verdict.candidates?.length ? 'none' : 'unsure';
    if (top && (await ask('youtube', { youtube: watchUrl(top.id) }, deps.localCheck)) === 'ok') {
      const value = watchUrl(top.id);
      if (await deps.replaceLink(row.id, 'youtube', row.youtube ?? '', value, 'ok')) {
        result = 'added';
        backups.added[row.id] = top.id;
        checks.set(`${row.id}|youtube`, { k: linkKey('youtube', value), at: Date.now(), ok: true });
        saveChecksSoon();
      }
    }
    backups.tried[row.id] = [detailsKey(row), Math.round(Date.now() / 1000), result];
    await saveBackups();
    return deps.searchers.youtube.pause();
  }

  /** How backup linking is going, for Settings: { on, added, unsure, none, left, perDay } */
  async function backupView() {
    await ready;
    const rows = (await db.load())?.tracks.rows ?? [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    let added = 0;
    for (const [id, video] of Object.entries(backups.added)) if (videoId(byId.get(id)?.youtube) === video) added++;
    const counts = { unsure: 0, none: 0 };
    for (const t of Object.values(backups.tried)) if (Array.isArray(t) && t[2] in counts) counts[t[2]]++;
    const left = (await deps.backupCandidates()).filter((r) => !backupTried(r)).length;
    return { on: await deps.backupOn(), added, ...counts, left, perDay: Math.round(DAY / SWEEP_EVERY) };
  }

  /** Takes off the YouTube links backup linking added (those still as it left them). → { removed } */
  async function removeBackups() {
    await ready;
    let removed = 0;
    for (const [id, video] of Object.entries(backups.added)) {
      const row = await rowOf(id);
      if (row && videoId(row.youtube) === video && (await deps.replaceLink(id, 'youtube', row.youtube, '', ''))) removed++;
      if (row && backups.tried[id]) backups.tried[id][2] = 'removed'; // (not added again)
      delete backups.added[id];
    }
    await saveBackups();
    return { removed };
  }

  // ── A few in the background ────────────────────────────────────────────
  let sweepTimer = null;
  function schedule(ms) {
    clearTimeout(sweepTimer);
    if (stopped) return;
    sweepTimer = setTimeout(sweep, ms);
    sweepTimer.unref?.();
  }
  /**
   * Picks a few tracks with links due a check: those in `first` before the rest (the tracks of
   * shared playlists: strangers play them, and you might not), then those checked longest ago
   * (never: a random few).
   */
  function pickForSweep(rows, n = SWEEP_TRACKS, now = Date.now(), first = new Set()) {
    const scored = [];
    for (const r of rows) {
      let oldest = Infinity;
      for (const s of HEALTH_SOURCES) {
        if (!due(r, s, now)) continue;
        const c = checks.get(`${r.id}|${s}`);
        oldest = Math.min(oldest, c && c.k === linkKey(s, r[s]) ? c.at : -Math.random());
      }
      if (oldest < Infinity) scored.push([oldest, r, first.has(r.id) ? 0 : 1]);
    }
    return scored
      .sort((a, b) => a[2] - b[2] || a[0] - b[0])
      .slice(0, n)
      .map(([, r]) => r);
  }
  async function sweep() {
    try {
      await ready;
      // (Not while there's work to do: only items waiting for a service, which don't stop the rest.)
      if (!working && nextIndex() < 0 && !(job?.status === 'running')) {
        const rows = (await db.load())?.tracks.rows ?? [];
        const pick = pickForSweep(rows, SWEEP_TRACKS, Date.now(), (await deps.priority?.().catch(() => null)) ?? new Set());
        enqueue(pick.flatMap((r) => HEALTH_SOURCES.filter((s) => due(r, s)).map((s) => ({ kind: 'check', trackId: r.id, source: s, why: 'sweep' }))));
        // One backup YouTube link looked for, when that's wanted.
        const next = (await deps.backupOn()) ? await nextBackup() : null;
        if (next) enqueue([{ kind: 'backup', trackId: next.id, source: 'youtube', why: 'backup' }]);
      }
    } catch {}
    schedule(SWEEP_EVERY);
  }

  // ── What Home shows ────────────────────────────────────────────────────
  /** The log, newest first (still broken first), without what you cleared: for Home. */
  async function view(data) {
    await ready;
    const byId = new Map((data?.tracks.rows ?? []).map((r) => [r.id, r]));
    let changed = false;
    if (data) {
      const before = log.length;
      log = log.filter((e) => byId.has(e.track_id)); // (deleted tracks)
      changed = log.length !== before;
    }
    for (const e of log) changed = reconcile(e, byId.get(e.track_id)) || changed;
    if (changed) saveLog();
    const now = Date.now();
    const latest = (e) => Math.max(when(e.found_at), when(e.replaced_at));
    const entries = log
      .filter((e) => !e.cleared_at)
      .sort((a, b) => Number(Boolean(a.how)) - Number(Boolean(b.how)) || latest(b) - latest(a))
      .map((e) => ({
        id: e.id,
        trackId: e.track_id,
        source: e.source,
        link: e.link,
        problem: e.problem,
        foundAt: e.found_at,
        checkedAt: e.checked_at || e.found_at,
        nextAt: e.how ? '' : iso(when(e.checked_at || e.found_at) + WEEK),
        replacement: e.replacement,
        replacedAt: e.replaced_at,
        how: e.how,
      }));
    let checked = 0;
    for (const c of checks.values()) if (now - c.at < 30 * DAY) checked++;
    return {
      entries,
      open: entries.filter((e) => !e.how).length,
      fixed: entries.filter((e) => e.how).length,
      checked, // links checked in the last 30 days
      cleared: log.filter((e) => e.cleared_at).length,
    };
  }

  /** Takes entries off the list ({ ids }), or puts them back ({ ids, restore: true }). → { changed } */
  async function clear(input) {
    await ready;
    const ids = new Set((Array.isArray(input?.ids) ? input.ids : []).map(String));
    const at = input?.restore === true ? '' : iso();
    let changed = 0;
    for (const e of log) {
      if (!ids.has(e.id) || Boolean(e.cleared_at) === Boolean(at)) continue;
      e.cleared_at = at;
      changed++;
    }
    if (changed) await saveLog();
    return { changed };
  }

  /** Looks at an entry's link again now (whatever the week says): { id } → { queued } */
  async function again(input) {
    await ready;
    const e = log.find((x) => x.id === String(input?.id ?? ''));
    if (!e) throw new HttpError(404, 'That’s no longer on the list');
    if (e.how) return { queued: false };
    unanswered.delete(`${e.track_id}|${e.source}`);
    enqueue([{ kind: 'check', trackId: e.track_id, source: e.source, why: 'again', force: true }], { first: true });
    return { queued: true };
  }

  /**
   * A track's link set elsewhere: by you (how 'you'), or by other linking ('copy', 'search'). An
   * entry for its old link is put right.
   */
  function linked(trackId, source, value, how = 'you') {
    const k = value ? linkKey(source, value) : '';
    let changed = false;
    for (const e of log) {
      if (e.track_id !== trackId || e.source !== source || e.how || keyOfEntry(e) === k) continue;
      resolve(e, how, value ?? '');
      changed = true;
    }
    if (changed) saveLog();
  }

  /**
   * A link for a track that has none working online (sharing a playlist: sharing.js), from each
   * of `sources` in turn: another copy of the song's link, or a clear search match that plays here
   * (findReplacement's rules: never a link you removed, nor one that stopped working). The first
   * found is linked, and an entry about that source's old link is put right.
   * → { source, value, how } | null. A service asking to wait (429) is thrown: the caller stops.
   */
  async function linkTrack(trackId, sources) {
    await ready;
    for (const source of sources) {
      const row = await rowOf(trackId);
      if (!row) return null;
      const avoid = new Set(log.filter((e) => e.track_id === row.id && e.source === source).map(keyOfEntry));
      if (row[source]) avoid.add(linkKey(source, row[source]));
      const { found, searched } = await findReplacement(row, source, avoid);
      if (found && (await deps.replaceLink(row.id, source, row[source] ?? '', found.value, 'ok'))) {
        linked(row.id, source, found.value, found.how);
        checks.set(`${row.id}|${source}`, { k: linkKey(source, found.value), at: Date.now(), ok: true });
        saveChecksSoon();
        return { source, value: found.value, how: found.how };
      }
      if (searched) await sleep(deps.searchers[source]?.pause() ?? 500);
    }
    return null;
  }

  /** A check made elsewhere (the background fill's first look at new links): noted, so it isn't repeated. */
  function noteChecked(trackId, source, link, status) {
    const k = link ? linkKey(source, link) : '';
    if (!k || !status) return;
    checks.set(`${trackId}|${source}`, { k, at: Date.now(), ok: status === 'ok' });
    saveChecksSoon();
  }

  return {
    ready,
    played,
    checkNow,
    checkPlaylist,
    job: jobView,
    cancelJob,
    view,
    clear,
    again,
    linked,
    linkTrack,
    noteChecked,
    /** Working through links right now (the page then follows the changes). */
    busy: () => working,
    /** The background checks start (once the app is served). */
    start() {
      schedule(SWEEP_FIRST);
      // (Replacements a restart cut short: looked for now, not a week on when the link is due again.)
      ready.then(() => {
        const items = [...replacing].map((id) => log.find((e) => e.id === id && !e.how)).filter(Boolean);
        if (items.length) enqueue(items.map((e) => ({ kind: 'replace', trackId: e.track_id, source: e.source, entryId: e.id })));
      });
    },
    /** The next background round, sooner (backup linking was just turned on). */
    soon: (ms = 15_000) => schedule(ms),
    backups: backupView,
    removeBackups,
    async stop() {
      stopped = true;
      clearTimeout(sweepTimer);
      clearTimeout(wakeTimer);
      if (checksTimer) await saveChecks();
      await saving;
    },
    /** Start over: nothing kept. */
    async reset() {
      cancelJob();
      queue.length = 0;
      queued.clear();
      log = [];
      checks = new Map();
      backups = { tried: {}, added: {} };
      await Promise.all([saveLog(), saveChecks(), saveBackups()]);
    },
    /** For a backup: the log's file (null if there's none). */
    raw: async () => {
      await ready;
      await saving;
      return log.length ? Buffer.from(logText()) : null;
    },
    /**
     * For backups: backup YouTube links' record (null when there's none). Not a cache: it knows
     * the links it added (for "Remove the ones it added") and the tracks you took them off (not
     * added again).
     */
    rawBackups: async () => {
      await ready;
      return Object.keys(backups.tried).length || Object.keys(backups.added).length ? JSON.stringify(backups) + '\n' : null;
    },
    /** From a backup, settings and caches only: when each link was last checked. */
    async restoreChecks(savedChecks) {
      await ready;
      if (!isObject(savedChecks?.checks)) return;
      checks = new Map();
      for (const [key, v] of Object.entries(savedChecks.checks)) {
        if (Array.isArray(v) && v.length >= 3) checks.set(key, { k: String(v[0]), at: Number(v[1]) * 1000, ok: v[2] === 1 });
      }
      saveChecksSoon();
    },
    /**
     * From a backup: its log (or none), its backup links' record (or none), and when each link was
     * last checked (or, without, the times here stay: they're per link). Replacements for links
     * found broken in the last week are looked for again (a restore loses those waiting to be).
     */
    async restore(text, backupLinks = null, savedChecks = null) {
      await ready;
      cancelJob();
      // (When each link was last checked, as the backup had it: not all checked again at once.)
      if (isObject(savedChecks?.checks)) {
        checks = new Map();
        for (const [key, v] of Object.entries(savedChecks.checks)) {
          if (Array.isArray(v) && v.length >= 3) checks.set(key, { k: String(v[0]), at: Number(v[1]) * 1000, ok: v[2] === 1 });
        }
      }
      log = text ? parseLog(text) : [];
      await saveLog();
      backups = { tried: isObject(backupLinks?.tried) ? backupLinks.tried : {}, added: isObject(backupLinks?.added) ? backupLinks.added : {} };
      await saveBackups();
      const recent = log.filter((e) => !e.how && e.problem && Date.now() - when(e.found_at) < WEEK);
      replacing = new Set(recent.map((e) => e.id));
      saveChecksSoon();
      if (recent.length && !stopped) enqueue(recent.map((e) => ({ kind: 'replace', trackId: e.track_id, source: e.source, entryId: e.id })));
    },
    // (For tests.)
    _: { due, pickForSweep, checks: () => checks, log: () => log, holds, backups: () => backups, sweep, work },
  };
}
