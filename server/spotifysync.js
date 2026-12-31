/**
 * Spotify Sync: playlists kept the same in Playlister and on Spotify, both ways. Tracks added or
 * removed on either side are added or removed on the other, and the order follows (Spotify's when
 * only it changed, else Playlister's); a track with no Spotify version (a file, a YouTube video…)
 * stays in Playlister only. The merge itself is syncmerge.js.
 *
 * How it goes, while Playlister runs: every five minutes (and once you've stopped changing things
 * here for a minute) it reads your list of Spotify playlists (two requests for all of them: each
 * has a version id), and goes through the synced playlists one at a time: one that changed on
 * either side since the last sync is read in full, merged, and both sides written. With "sync all",
 * new playlists on either side follow; else new Spotify ones are offered (Home). A synced playlist
 * deleted in Playlister is renamed DELETED_<name> on Spotify (Spotify's API can't delete one); one
 * deleted on Spotify stops syncing and, as you chose (`whenGone`), moves to a folder "Deleted in
 * Spotify" here, is deleted here too, or stays as it is. "Deleted" takes being missing from a
 * complete list of your playlists, still missing a couple of minutes later; several at once, set
 * to delete, go to the folder instead, for your OK.
 *
 * Which is which: a synced playlist here and its Spotify one are paired by their ids, never by name,
 * so a rename on either side is a rename on the other. Names are only looked at so there aren't two
 * of one: your Spotify playlists' names are kept (`known`, from each read of the list), a rename or a
 * new playlist here that would take one of them is refused (nameTaken) or waits (`clashes`), and a
 * playlist about to be made on one side is joined to the unsynced one of that name on the other.
 *
 * Safety: nothing is ever taken from a read that failed or came back short; a sync that would
 * remove a lot from either side (over a fifth of a playlist, at least 25 tracks) waits for your OK;
 * and when Spotify's answers go wrong (it's down, its API changed, it signed Playlister out, it
 * asked to wait), or the account connected isn't the one synced with, the sync pauses, says why,
 * and tries again now and then, changing nothing meanwhile.
 *
 * Saved in data/spotify-sync.json: { on, mode: 'all' | 'chosen', privacy: 'private' | 'public',
 * whenGone: 'folder' | 'delete' | 'keep', folderId, goneFolderId, userId, accountKey, playlists:
 * { [playlistId]: { spotifyId, snapshot, base: [sids], name, description, own: [trackIds], syncedAt,
 * held, seen, missing, there, was } }, offers, skip, skipLocal, renamed, gone, tried, paused, known,
 * clashes, making }. `base` is each playlist as it was last synced, on both sides: what makes
 * "removed on one side" tell from "added on the other". `there`: the name and description Spotify had
 * then; `was`: the name before Playlister last renamed it there. `skipLocal`: playlists here not to be
 * synced (→ the Spotify id it had, or true). `making`: ones being made on Spotify, not confirmed yet.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HttpError, isObject, sleep, writeAtomic } from './util.js';
import { mergeSync, remoteOps } from './syncmerge.js';
import * as spotify from './spotifyuser.js';

const EVERY = 30_000; // (what's due is looked at)
const CHECK = 5 * 60_000; // (Spotify's side is looked at)
const QUIET = 60_000; // (Playlister's changes go once it's been still this long…)
const AT_MOST = 10 * 60_000; // (…or this long after, at the latest)
const TRY_AGAIN = { down: 10 * 60_000, changed: 30 * 60_000, forbidden: 30 * 60_000, auth: 30 * 60_000, account: 30 * 60_000 };
const LOOK_AGAIN = 30 * 86400_000; // (a track with no Spotify version found: looked for again)
const FOLDER = 'Synced from Spotify';
const GONE_FOLDER = 'Deleted in Spotify';
const GONE_AFTER = 2 * 60_000; // (missing from Spotify's list this long, on two reads: deleted there)
const MANY_GONE = 3; // (this many deleted on Spotify at once, set to delete here: moved instead, for your OK)
const WHEN_GONE = new Set(['folder', 'delete', 'keep']);
const whenGoneOf = (v) => (WHEN_GONE.has(v) ? v : 'folder');
const uri = (sid) => `spotify:track:${sid}`;
/** Spotify's empty entries in a playlist: tracks it won't list (see "Tracks Spotify won't list"). */
const nullCount = (items) => items.filter((i) => !i.sid && !i.uri && !i.local).length;
/** A name or description as compared: Spotify and Playlister space them differently. */
const squash = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
/** A name as compared with others: two that differ only in case or spacing are the same to you. */
const fold = (v) => squash(v).normalize('NFC').toLowerCase();
const NOT_OWNER = 'Its name isn’t synced: only the playlist’s owner can rename it on Spotify';
const NAME_LAG = 10 * 60_000; // (Spotify may still give a playlist's old name this long after a rename)
const MAKE_AGAIN = 2 * 60_000; // (one maybe made on Spotify, no answer: looked for this long before another)
/** More than this many removals from a playlist of `n` waits for your OK. */
export const tooMany = (n) => Math.max(25, Math.ceil(n * 0.2));

/**
 * What went wrong, for the pause: 'limit' (asked to wait), 'down' (no answer, or a server error),
 * 'auth' (signed out), 'forbidden' (refused), 'changed' (an answer Playlister doesn't expect: its API
 * changed?). → { kind, message }
 */
export function classify(err) {
  const s = err?.spotify;
  const where = s?.path ? ` (${s.method ?? 'GET'} ${s.path.replace(/\?.*$/, '')}${s.status ? `: ${s.status}` : ''}${s.message ? `, “${s.message}”` : ''})` : '';
  if (s?.account) return { kind: 'account', message: err.message };
  if (err?.status === 429 || s?.status === 429) return { kind: 'limit', message: `Spotify asked Playlister to wait${err.retryAfter ? ` ${Math.ceil(err.retryAfter / 60_000)} min` : ''} before asking again` };
  if (s?.shape || s?.status === 404 || s?.status === 410 || s?.status === 400 || s?.status === 405) {
    return { kind: 'changed', message: `Spotify answered in a way Playlister doesn’t expect${where}. Spotify may have changed its API: a newer Playlister may be needed` };
  }
  if (s?.status === 401) return { kind: 'auth', message: 'Spotify signed Playlister out: connect your Spotify account again (Settings → Spotify)' };
  if (s?.status === 403) {
    return { kind: 'forbidden', message: `Spotify refused${where}. Connect your account again (Settings → Spotify); if that doesn’t help, the Spotify app’s owner may need Spotify Premium again` };
  }
  return { kind: 'down', message: `Spotify isn’t answering${where}` };
}

/**
 * @param {object} o
 * @param {string} o.dataDir
 * @param {() => Promise<{ connected: boolean, canSync: boolean, key: string }>} o.account the connection, whether it may
 *   sync, and which sign-in it is (another key: maybe another account)
 * @param {() => Promise<string>} o.token an access token for your account
 * @param {() => Promise<unknown>} o.version another object when the library changed
 * @param {() => Promise<{ id, name, description }[]>} o.playlists Playlister's playlists
 * @param {(id: string) => Promise<{ key: string, sid: string | null }[] | null>} o.entries a playlist's tracks
 * @param {(id: string, change: { from: string[], list: object[], tracks: Map<string, object> }) => Promise<void>} o.applyLocal
 *   writes a playlist's merged tracks (`from`: what it was merged from: if it changed since, it throws)
 * @param {(p: { name, description, items, folderId }) => Promise<string>} o.importPlaylist a Spotify playlist into Playlister → its id
 * @param {(id: string, details: { name?, description? }) => Promise<void>} o.renameLocal
 * @param {(id: string) => Promise<void>} o.deletePlaylist deletes a playlist here (one deleted on Spotify)
 * @param {(id: string, folderId: string) => Promise<void>} o.moveToFolder moves a playlist into a folder (at its end)
 * @param {(name: string, id?: string) => Promise<string>} o.folder the folder with that id if it's still
 *   there, else the one of that name (made if need be) → its id
 * @param {(trackId: string) => Promise<boolean>} [o.findVersion] looks for a track's Spotify version (linked if found)
 * @param {() => void} [o.changed] Playlister's playlists were changed here (the page reloads)
 * @param {(sids: string[]) => Promise<Map<string, string>>} [o.titles] the library's names for these Spotify ids
 *   ("Title · Artist"), for previews
 * @param {(keys: string[]) => Promise<Map<string, string>>} [o.trackTitles] the same, by track id
 * @param {string} [o.inboxName] your Spotify playlist that's Playlister's inbox: never synced
 */
export function createSync(o) {
  const file = path.join(o.dataDir, 'spotify-sync.json');
  const fresh = () => ({
    on: false,
    mode: 'chosen',
    privacy: 'private',
    whenGone: 'folder',
    folderId: '',
    goneFolderId: '',
    userId: '',
    accountKey: '',
    playlists: {},
    offers: {},
    skip: {},
    skipLocal: {},
    renamed: {},
    gone: {},
    tried: {},
    paused: null,
    known: [],
    clashes: {},
    making: {},
  });
  let state = fresh();
  const loaded = (async () => {
    try {
      const saved = JSON.parse(await fsp.readFile(file, 'utf8'));
      if (isObject(saved)) state = { ...fresh(), ...saved };
    } catch {}
  })();
  const save = () => writeAtomic(file, JSON.stringify(state, null, 2) + '\n');

  // One thing at a time: a sync, an import, a change of settings.
  let chain = Promise.resolve();
  function one(fn) {
    const run = chain.then(fn);
    chain = run.catch(() => {});
    return run;
  }
  let working = false;
  let job = null; // bringing playlists in: { status, total, done, current, error }
  let lastCheck = 0;
  let seen = null;
  let changedAt = 0;
  let pendingSince = 0;
  let wanted = new Set(); // playlists to sync now (opened, "Sync now")
  const inspected = new Map(); // `${spotifyId}:${snapshot}` → what syncing it would leave out (inspect)
  let failures = 0;

  /**
   * Your account's access token. `check`: the account connected must be the one synced with (a
   * sign-in that's new is asked who it is: another account's playlists would all look deleted, and
   * yours would go to it). `adopt`: another one is fine: what was synced with the old one isn't any
   * more (turning sync on with this one).
   */
  async function account({ check = true, adopt = false } = {}) {
    const a = await o.account();
    if (!a.connected) throw Object.assign(new HttpError(409, 'Connect your Spotify account first (Settings → Spotify)'), { spotify: { status: 401 } });
    if (!a.canSync) throw Object.assign(new HttpError(409, 'Connect your Spotify account again to allow syncing: Spotify asks you to let Playlister change your playlists'), { spotify: { status: 401 } });
    const token = await o.token();
    if ((check || adopt) && a.key && a.key !== state.accountKey) {
      const who = await spotify.me(token);
      const id = who?.id ?? '';
      if (id && state.userId && id !== state.userId && Object.keys(state.playlists).length) {
        if (!adopt) {
          throw Object.assign(
            new HttpError(
              409,
              `The Spotify account connected (${who.display_name || id}) isn’t the one your playlists sync with. Connect that one again (Settings → Spotify), or sync with this one instead (Settings → Spotify Sync)`,
            ),
            { spotify: { account: true } },
          );
        }
        // (The old account's playlists stay as they are, on both sides: just not synced any more.)
        Object.assign(state, { playlists: {}, offers: {}, skip: {}, renamed: {}, gone: {}, folderId: '', goneFolderId: '', known: [], clashes: {}, making: {} });
      }
      if (id) {
        state.userId = id;
        state.accountKey = a.key;
        await save();
      }
    }
    return token;
  }
  let other = { key: '', id: '' }; // (a sign-in that isn't the one synced with, asked who it is)
  async function userId(token) {
    // (Another account connected, being paired now: its playlists are the ones that are yours.)
    const key = (await o.account()).key;
    if (key && state.accountKey && key !== state.accountKey) {
      if (other.key !== key) other = { key, id: (await spotify.me(token))?.id ?? '' };
      return other.id;
    }
    if (!state.userId) state.userId = (await spotify.me(token))?.id ?? '';
    return state.userId;
  }
  const isInbox = (p) => o.inboxName && p.name.trim().toLowerCase() === o.inboxName;

  /** Spotify playlists you can sync: yours, or collaborative ones (Spotify shows others' only by name). */
  async function syncable(token) {
    const me = await userId(token);
    const all = await spotify.myPlaylists(token);
    // (Each once: a list that shifts between two pages gives one twice, which would come in twice,
    // and may have skipped another.)
    const once = [...new Map(all.map((p) => [p.id, p])).values()];
    const out = once.map((p) => ({ ...p, mine: p.owner === me || p.collaborative }));
    out.complete = all.complete !== false && once.length === all.length; // (every one of them: else none is taken as deleted)
    if (me === state.userId) {
      const names = out.filter((p) => p.mine).map((p) => ({ id: p.id, name: p.name }));
      const listed = new Set(names.map((p) => p.id));
      state.known = out.complete ? names : [...names, ...state.known.filter((p) => !listed.has(p.id))];
    }
    return out;
  }

  // ── No two of a name ───────────────────────────────────────────────────
  const pidOf = (spotifyId) => Object.keys(state.playlists).find((pid) => state.playlists[pid].spotifyId === spotifyId);
  const nowKnown = (id, name) => (state.known = [...state.known.filter((p) => p.id !== id), { id, name }]);
  /**
   * Your Spotify playlist that has `name` already, other than the one `pid` syncs with: { id, name,
   * pid: the playlist here it's synced with, if any } | { inbox: true } | null. One that's about to
   * give the name up (renamed or deleted here, not sent yet) doesn't count.
   */
  async function clash(pid, name, list = state.known) {
    const key = fold(name);
    if (o.inboxName && key === o.inboxName) return { inbox: true, name };
    const own = state.playlists[pid]?.spotifyId;
    const here = new Map((await o.playlists()).map((p) => [p.id, p]));
    let found = null;
    for (const p of list) {
      if (p.id === own || p.mine === false || fold(p.name) !== key) continue;
      const by = pidOf(p.id);
      if (!by) return { id: p.id, name: p.name }; // (one to join, sooner than one that's taken)
      const rec = state.playlists[by];
      const leaving = !here.has(by) || (fold(here.get(by).name) !== fold(rec.name) && !rec.nameNote);
      if (!leaving) found ??= { id: p.id, name: p.name, pid: by };
    }
    return found;
  }
  const clashText = (c) => (c.inbox ? `“${c.name}” is the name of Playlister’s inbox on Spotify, which isn’t synced` : `Spotify already has a playlist called “${c.name}”`);
  /** The playlist here that isn't synced and is this Spotify one: it was synced with it, was being made as it, or has its name. */
  function counterpart(sp, playlists) {
    const free = playlists.filter((p) => !state.playlists[p.id] && !isInbox(p));
    return (
      free.find((p) => state.skipLocal[p.id] === sp.id) ??
      free.find((p) => state.making[p.id] && fold(state.making[p.id].name) === fold(sp.name)) ??
      free.find((p) => !state.skipLocal[p.id] && fold(p.name) === fold(sp.name)) ??
      free.find((p) => fold(p.name) === fold(sp.name)) ??
      null
    );
  }
  /** The Spotify playlist made for `pid` by a request whose answer never came, if it's there. */
  function madeBefore(pid, list) {
    const m = state.making[pid];
    return (m && list.find((p) => p.mine && !pidOf(p.id) && fold(p.name) === fold(m.name))) || null;
  }
  /**
   * Makes `p` on Spotify, unless one of that name is there. → { id, snapshot }. It's noted first: a
   * request can make it and its answer be lost, and asking again would make another.
   */
  async function make(token, p) {
    const c = await clash(p.id, p.name);
    if (c) throw new HttpError(409, `${clashText(c)}: give this one another name first`);
    const before = state.making[p.id];
    if (before && Date.now() - before.at < MAKE_AGAIN) throw new HttpError(409, `Spotify didn’t say whether it made “${before.name}”. Try again in a couple of minutes: if it did, that one is used`);
    state.making[p.id] = { name: p.name, at: Date.now() };
    await save();
    try {
      const made = await spotify.createPlaylist(token, { name: p.name, description: p.description ?? '', isPublic: state.privacy === 'public' });
      nowKnown(made.id, p.name);
      return made;
    } catch (err) {
      const status = err?.spotify?.status ?? 0;
      if (status >= 400 && status < 500) {
        delete state.making[p.id]; // (refused: it wasn't made)
        await save();
      }
      throw err;
    }
  }
  /** `pid` is synced with a Spotify playlist now: what was kept about them not being is dropped. */
  function paired(pid, spotifyId) {
    delete state.skip[spotifyId];
    delete state.offers[spotifyId];
    delete state.renamed[spotifyId];
    delete state.skipLocal[pid];
    delete state.clashes[pid];
    delete state.making[pid];
  }
  /** A playlist here and one on Spotify, neither synced, synced from now on: merged both ways, nothing removed. */
  async function join(token, p, sp) {
    const r = await readRemote(token, sp.id);
    state.playlists[p.id] = {
      spotifyId: sp.id,
      snapshot: '',
      base: [],
      unlisted: [...unlistedAtStart((await o.entries(p.id)) ?? [], r)],
      nulls: r.nulls,
      foreign: r.foreign,
      // (Made as something else, its answer lost, and renamed here since: that rename is still to go.)
      name: state.making[p.id]?.name ?? p.name,
      description: p.description ?? '',
      own: [],
      createdAt: new Date().toISOString(),
      seen: true,
      held: null,
    };
    paired(p.id, sp.id);
    await save();
    await syncOne(token, p.id, state.playlists[p.id], '', { force: true });
  }

  // ── One playlist ───────────────────────────────────────────────────────
  /** Spotify's side, read in full: { remote: sids, foreign, meta: { sid → track }, items, info } */
  async function readRemote(token, spotifyId) {
    const info = await spotify.playlistInfo(token, spotifyId);
    const items = await spotify.playlistItems(token, spotifyId);
    const meta = new Map(items.filter((i) => i.sid && i.track).map((i) => [i.sid, i.track]));
    return { info, items, remote: items.filter((i) => i.sid).map((i) => i.sid), foreign: items.some((i) => !i.sid), meta, nulls: nullCount(items) };
  }

  // ── Tracks Spotify won't list ──────────────────────────────────────────
  // A track removed from Spotify (greyed out in its apps) is an empty entry in what its API gives:
  // no id, no name. It can't be brought in from Spotify (a Spotify export has it), and a track here
  // that Spotify turns into one must not be taken as removed there. Such tracks are "unlisted":
  // kept here as Playlister's own, left alone on Spotify (rec.unlisted: their keys here; rec.nulls:
  // how many empty entries Spotify gave last time).
  /** The track keys here that are unlisted now (see above). */
  function unlistedNow(rec, local, r) {
    const listed = new Set(r.remote);
    const was = new Set(rec.unlisted ?? []);
    const out = new Set();
    // (One Spotify lists again isn't any more: then it's the one track on both sides.)
    for (const e of local) if (was.has(e.key) && !(e.sid && listed.has(e.sid))) out.add(e.key);
    // More empty entries than last time, and tracks gone from Spotify's list: they went unlisted,
    // rather than removed. (Some may have been removed as well: kept here, the safe way to be wrong.)
    if (r.nulls > (rec.nulls ?? 0)) {
      const gone = new Set(rec.base.filter((sid) => !listed.has(sid)));
      for (const e of local) if (e.sid && gone.has(e.sid)) out.add(e.key);
    }
    return out;
  }
  /** Turning sync on with a library you have (an export, say): its tracks Spotify doesn't list, when it gives empty entries. */
  function unlistedAtStart(local, r) {
    if (!r.nulls) return new Set();
    const listed = new Set(r.remote);
    return new Set(local.filter((e) => e.sid && !listed.has(e.sid)).map((e) => e.key));
  }
  /** A playlist's tracks here as the merge sees them: unlisted ones as Playlister's own. */
  const asMerged = (local, unlisted) => local.map((e) => (unlisted.has(e.key) ? { ...e, sid: null } : e));

  /** Makes Spotify's playlist `target`, from `current`. → the new snapshot (or the old one) */
  async function writeRemote(token, spotifyId, current, target, foreign, snapshot) {
    let snap = snapshot;
    for (const op of remoteOps(current, target, { foreign })) {
      if (op.op === 'remove') snap = (await spotify.removeItems(token, spotifyId, op.sids.map(uri), snap)) || snap;
      else if (op.op === 'replace') snap = (await spotify.replaceItems(token, spotifyId, op.sids.map(uri))) || snap;
      else snap = (await spotify.addItems(token, spotifyId, op.sids.map(uri), op.position)) || snap;
    }
    return snap;
  }

  /** Renames a Spotify playlist; false when Spotify won't (only its owner may: a collaborative one). */
  async function renameRemote(token, spotifyId, details) {
    try {
      await spotify.changePlaylist(token, spotifyId, details);
      return true;
    } catch (err) {
      if (err?.spotify?.status === 403) return false;
      throw err;
    }
  }

  /**
   * A synced playlist's name and description: the side that changed them since the last sync
   * (Playlister's if both), given what Spotify has (`info`). A name another of your Spotify playlists
   * has already isn't sent: it stays here, noted, until one of them changes.
   */
  async function syncNames(token, pid, rec, info) {
    const p = (await o.playlists()).find((x) => x.id === pid);
    if (!p) return;
    const last = rec.there ?? (rec.error === NOT_OWNER ? info : { name: rec.name, description: rec.description ?? '' });
    const names = { name: rec.name, description: rec.description ?? '' };
    const there = { name: info.name ?? '', description: info.description ?? '' };
    // (Just renamed there by Playlister, and still given by its old name: not a rename back.)
    if (rec.was && Date.now() - rec.was.at < NAME_LAG && squash(there.name) === squash(rec.was.name)) there.name = last.name;
    for (const k of ['name', 'description']) {
      // (DELETED_… is Playlister's own mark, say from before a restore: never a name to take here.)
      const theirs = k === 'name' && there.name.startsWith('DELETED_') ? last.name : there[k];
      if (squash(p[k]) !== squash(names[k])) names[k] = p[k] ?? '';
      else if (squash(theirs) !== squash(last[k])) names[k] = theirs;
    }
    if (squash(names.name) !== squash(p.name) || squash(names.description) !== squash(p.description)) {
      await o.renameLocal(pid, names);
      o.changed?.();
    }
    const send = {};
    for (const k of ['name', 'description']) if (squash(names[k]) !== squash(there[k])) send[k] = names[k];
    let note = null;
    let kept = names.name;
    if ('name' in send) {
      const c = await clash(pid, names.name);
      if (c) {
        note = `${clashText(c)}, so this one is still “${there.name}” there: rename either`;
        kept = rec.name; // (still to be sent)
        delete send.name;
      }
    }
    if (Object.keys(send).length) {
      const mine = !info.owner || info.owner === state.userId;
      if (mine && (await renameRemote(token, rec.spotifyId, send))) {
        if ('name' in send) {
          rec.was = { name: there.name, at: Date.now() };
          nowKnown(rec.spotifyId, send.name);
          delete state.renamed[rec.spotifyId];
        }
        Object.assign(there, send);
      } else note ??= NOT_OWNER;
    }
    Object.assign(rec, { name: kept, description: names.description, there, nameNote: note });
    if (rec.error === NOT_OWNER) rec.error = null; // (where it was kept before)
    await save();
  }

  /** Whether a playlist changed here since it was last synced (its tracks or description; its name: the round's own step). */
  async function changedHere(pid, rec) {
    const local = await o.entries(pid);
    if (!local) return false;
    const unlisted = new Set(rec.unlisted ?? []);
    const sids = local.filter((e) => e.sid && !unlisted.has(e.key)).map((e) => e.sid).join();
    if (sids !== rec.base.join() && sids !== rec.unsent) return true;
    const p = (await o.playlists()).find((x) => x.id === pid);
    return Boolean(p && squash(p.description) !== squash(rec.description));
  }

  /**
   * Syncs one playlist (both sides, as merged). `force`: even if neither side's version moved.
   * Spotify's side is always read first (its list of playlists can lag behind a change there).
   * → what changed
   */
  async function syncOne(token, pid, rec, remoteSnapshot, { force = false } = {}) {
    const local = await o.entries(pid);
    if (!local) return null;
    if (!force && remoteSnapshot === rec.snapshot && !rec.writing && !(await changedHere(pid, rec))) return null;
    const r = await readRemote(token, rec.spotifyId);
    await syncNames(token, pid, rec, r.info); // (first: tracks waiting for your OK don't hold up a rename)
    const unlisted = unlistedNow(rec, local, r);
    // (A write to Spotify that didn't finish, say a rewrite of 300 tracks cut off after 100: merged
    // both ways this once, nothing removed, rather than take what's missing there as removed.)
    const m = mergeSync({ base: rec.writing ? [] : rec.base, remote: r.remote, local: asMerged(local, unlisted) });
    // A lot removed from either side: wait for your OK (unless you gave it).
    if (!rec.allow && (m.removedLocal > tooMany(local.length) || m.removedRemote > tooMany(r.remote.length))) {
      rec.held = { at: new Date().toISOString(), removedLocal: m.removedLocal, removedRemote: m.removedRemote, addedLocal: m.addedLocal.length, addedRemote: m.addedRemote };
      await save();
      return { held: true };
    }
    // Playlister's side first (a change made here meanwhile: this one waits for the next round)…
    const localAfter = m.local.map((e) => e.key ?? `+${e.sid}`);
    if (localAfter.join('\n') !== local.map((e) => e.key).join('\n')) {
      await o.applyLocal(pid, { from: local.map((e) => e.key), list: m.local, tracks: r.meta });
      o.changed?.();
    }
    // …then Spotify's.
    let snapshot = r.info.snapshot || rec.snapshot;
    let base = m.remote; // (both sides agree on it: the next sync's base)
    const ops = remoteOps(r.remote, m.remote, { foreign: r.foreign });
    if (ops.length) {
      rec.writing = true;
      await save();
      snapshot = (await writeRemote(token, rec.spotifyId, r.remote, m.remote, r.foreign, snapshot)) || snapshot;
    }
    let unsent = '';
    if (r.foreign) {
      // (Spotify's own local files or episodes in it: its API can't put everything as merged, so
      // the base is what Spotify has. What it couldn't take stays here, not sent again and again.)
      const after = ops.length ? await readRemote(token, rec.spotifyId) : r;
      base = after.remote;
      snapshot = after.info.snapshot || snapshot;
      if (base.join() !== m.remote.join()) unsent = m.remote.join();
    }
    // (`own`: tracks with no Spotify version it came with, Spotify's local files say: never looked up.
    // Ones added since are, so they can reach Spotify: see the round.)
    const present = new Set(((await o.entries(pid)) ?? []).map((e) => e.key));
    const own = (rec.own ?? []).filter((k) => present.has(k));
    const kept = new Set(m.local.map((e) => e.key).filter(Boolean));
    Object.assign(rec, {
      base,
      snapshot,
      foreign: r.foreign,
      own,
      unsent,
      unlisted: [...unlisted].filter((k) => kept.has(k)),
      nulls: r.nulls,
      writing: false,
      syncedAt: new Date().toISOString(),
      held: null,
      allow: false,
      error: null,
    });
    await save();
    return { addedLocal: m.addedLocal.length, removedLocal: m.removedLocal, addedRemote: m.addedRemote, removedRemote: m.removedRemote };
  }

  /** A Spotify playlist brought into Playlister (and synced from then on). → its id here */
  async function bringIn(token, sp) {
    const r = await readRemote(token, sp.id);
    // (Into "Synced from Spotify": the one made for it, else one of that name, else a new one.)
    state.folderId = await o.folder(FOLDER, state.folderId);
    const pid = await o.importPlaylist({ name: r.info.name || sp.name, description: r.info.description, items: r.items, folderId: state.folderId });
    state.playlists[pid] = {
      spotifyId: sp.id,
      snapshot: r.info.snapshot,
      base: r.remote,
      foreign: r.foreign,
      name: r.info.name || sp.name,
      description: r.info.description ?? '',
      there: { name: r.info.name || sp.name, description: r.info.description ?? '' },
      // (Its tracks with no Spotify version, Spotify's local files: not looked up on Spotify.)
      own: ((await o.entries(pid)) ?? []).filter((e) => !e.sid).map((e) => e.key),
      // (Tracks Spotify won't list: not brought in, as Spotify gives nothing of them.)
      unlisted: [],
      nulls: r.nulls,
      syncedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      seen: true, // (it came from your list of playlists)
      held: null,
    };
    paired(pid, sp.id);
    o.changed?.();
    await save();
    return pid;
  }

  /** A Playlister playlist made on Spotify (and synced from then on). */
  async function sendOut(token, p) {
    const made = await make(token, p);
    state.playlists[p.id] = { spotifyId: made.id, snapshot: made.snapshot, base: [], foreign: false, name: p.name, description: p.description ?? '', own: [], createdAt: new Date().toISOString(), held: null };
    paired(p.id, made.id);
    await save();
    await syncOne(token, p.id, state.playlists[p.id], made.snapshot, { force: true });
  }

  // ── A round ────────────────────────────────────────────────────────────
  /** Pauses the sync, saying why (nothing changes on either side until it works again). */
  async function pause(err) {
    const c = classify(err);
    if (c.kind === 'down' && ++failures < 2) return; // (once can be a blip)
    const key = (await o.account().catch(() => null))?.key ?? '';
    state.paused = { ...c, key, since: state.paused?.since ?? new Date().toISOString(), next: Date.now() + (c.kind === 'limit' ? Math.max(60_000, err?.retryAfter ?? 60_000) : TRY_AGAIN[c.kind]) };
    await save();
  }

  /** Synced playlists deleted on Spotify: not synced any more; here, as you chose (whenGone). */
  async function goneOnSpotify(pids, here) {
    // (Several at once, set to delete: moved to the folder instead, for your OK. Rare, and a list
    // that's wrong shouldn't cost you your playlists.)
    const many = state.whenGone === 'delete' && pids.length >= MANY_GONE;
    const action = many ? 'folder' : whenGoneOf(state.whenGone);
    const at = new Date().toISOString();
    for (const pid of pids) {
      const rec = state.playlists[pid];
      const name = here.get(pid)?.name ?? rec.name;
      // (Just restored from a backup, and not on Spotify now: kept as restored, whatever the setting.)
      const act = rec.restored ? 'keep' : action;
      delete state.playlists[pid];
      state.skipLocal[pid] = rec.spotifyId; // (with sync all, never made on Spotify again; recovered there, it's this one)
      if (act === 'delete' && here.has(pid)) {
        await o.deletePlaylist(pid);
        state.gone[pid] = { name, at, action: 'deleted' };
      } else {
        if (act === 'folder' && here.has(pid)) {
          state.goneFolderId = await o.folder(GONE_FOLDER, state.goneFolderId);
          await o.moveToFolder(pid, state.goneFolderId);
        }
        state.gone[pid] = { name, at, action: act === 'folder' ? 'moved' : 'kept', ...(many && act === 'folder' ? { held: true } : {}) };
      }
      await save();
    }
    o.changed?.();
  }

  async function round({ checkSpotify = false } = {}) {
    await loaded;
    if (!state.on || job?.status === 'running') return;
    if (state.paused && Date.now() < state.paused.next && !wanted.size) {
      // (Paused over the account, and you've connected again since: tried now.)
      const signIn = ['auth', 'forbidden', 'account'].includes(state.paused.kind) && (await o.account().catch(() => null))?.key;
      if (!signIn || signIn === state.paused.key) return;
    }
    let playlists = await o.playlists();
    const due = wanted.size > 0 || checkSpotify || !lastCheck || Date.now() - lastCheck >= CHECK;
    const localDue = pendingSince && ((Date.now() - changedAt >= QUIET) || Date.now() - pendingSince >= AT_MOST);
    if (!due && !localDue && !state.paused) return;
    working = true;
    try {
      const token = await account();
      const list = await syncable(token);
      lastCheck = Date.now();
      const byId = new Map(list.map((p) => [p.id, p]));
      let here = new Map(playlists.map((p) => [p.id, p]));
      if (state.paused || failures) {
        state.paused = null;
        failures = 0;
      }
      // Deleted here: renamed on Spotify (its API can't delete a playlist).
      for (const [pid, rec] of Object.entries(state.playlists)) {
        if (here.has(pid)) continue;
        const sp = byId.get(rec.spotifyId);
        // (Only its owner can rename it: a collaborative one of someone else's just stops syncing.)
        if (sp && sp.owner === state.userId && !sp.name.startsWith('DELETED_')) {
          if (await renameRemote(token, rec.spotifyId, { name: `DELETED_${sp.name}` })) nowKnown(rec.spotifyId, `DELETED_${sp.name}`);
        }
        state.renamed[rec.spotifyId] = { name: rec.name, at: new Date().toISOString() };
        delete state.playlists[pid];
        await save();
      }
      // Deleted on Spotify: gone from a complete list of your playlists, having been in it (one just
      // made may not show yet), and still gone a couple of minutes later (the list can lag, or blink).
      const goneNow = [];
      let missing = false;
      for (const [pid, rec] of Object.entries(state.playlists)) {
        if (byId.has(rec.spotifyId)) {
          if (!rec.seen || rec.missing || rec.restored) missing = true;
          rec.seen = true;
          delete rec.missing;
          delete rec.restored;
          continue;
        }
        if (!rec.seen || !list.complete) continue;
        rec.missing ??= { since: Date.now(), reads: 0 };
        rec.missing.reads++;
        missing = true;
        if (rec.missing.reads >= 2 && Date.now() - rec.missing.since >= GONE_AFTER) goneNow.push(pid);
      }
      if (goneNow.length) {
        await goneOnSpotify(goneNow, here);
        // (Read again: one deleted here just now isn't "new here", to be made on Spotify.)
        playlists = await o.playlists();
        here = new Map(playlists.map((p) => [p.id, p]));
      } else if (missing) await save();
      // Renamed on either side: before anything new is made, which may want a name just given up. (By
      // the list's names, as a rename may not move Spotify's version id; then as the playlist says.)
      for (const [pid, rec] of Object.entries(state.playlists)) {
        const sp = byId.get(rec.spotifyId);
        const p = here.get(pid);
        if (!sp?.mine || !p) continue;
        const lagging = rec.was && Date.now() - rec.was.at < NAME_LAG && squash(sp.name) === squash(rec.was.name);
        const there = !lagging && squash(sp.name) !== squash(rec.there?.name ?? rec.name);
        if (squash(p.name) === squash(rec.name) && !there && !rec.nameNote) continue;
        if (rec.nameNote === NOT_OWNER && squash(p.name) === squash(rec.name) && !there) continue;
        try {
          await syncNames(token, pid, rec, await spotify.playlistInfo(token, rec.spotifyId));
        } catch (err) {
          if (err?.spotify) throw err;
          rec.error = err?.message ?? String(err);
          await save();
        }
      }
      playlists = await o.playlists();
      // New on either side: with "sync all", they follow; else Spotify's are offered. One of the same
      // name on the other side, not synced either, is taken as the same playlist, not made twice; when
      // that isn't clear (it's one you chose not to sync, or there's a synced one of that name), you're asked.
      const synced = new Set(Object.values(state.playlists).map((r) => r.spotifyId));
      const fresh = list.filter((p) => p.mine && !synced.has(p.id) && !state.skip[p.id] && !state.renamed[p.id] && !isInbox(p) && !p.name.startsWith('DELETED_'));
      const offers = {};
      for (const sp of fresh) {
        const twin = counterpart(sp, playlists);
        const same = twin ? 'unsynced' : playlists.some((p) => state.playlists[p.id] && fold(p.name) === fold(sp.name)) ? 'synced' : '';
        if (state.mode === 'all' && twin && (!state.skipLocal[twin.id] || state.skipLocal[twin.id] === sp.id)) await join(token, twin, sp);
        else if (state.mode === 'all' && !same) {
          await bringIn(token, sp);
          playlists = await o.playlists();
        } else offers[sp.id] = { name: sp.name, total: sp.total, at: state.offers[sp.id]?.at ?? new Date().toISOString(), same };
      }
      state.offers = offers;
      const clashes = {};
      for (const p of playlists) {
        if (state.mode !== 'all' || state.playlists[p.id] || state.skipLocal[p.id] || isInbox(p)) continue;
        const made = madeBefore(p.id, list);
        const c = made ? null : await clash(p.id, p.name);
        if (made) await join(token, p, made);
        else if (c) clashes[p.id] = { name: p.name, spotifyId: c.id, taken: Boolean(c.pid) };
        else {
          try {
            await sendOut(token, p);
          } catch (err) {
            if (err?.spotify) throw err; // (else: maybe made already, looked for again next round)
          }
        }
      }
      state.clashes = clashes;
      for (const pid of Object.keys(state.making)) if (!here.has(pid)) delete state.making[pid];
      await save();
      // Each synced playlist that changed on either side. Here: compared with how it was last synced
      // (a change made before a restart, or in a round that failed, still goes), once you've stopped
      // changing things for a minute.
      const settled = Date.now() - changedAt >= QUIET || (pendingSince && Date.now() - pendingSince >= AT_MOST);
      if (localDue) pendingSince = 0;
      for (const [pid, rec] of Object.entries(state.playlists)) {
        if (rec.held && !rec.allow) continue;
        const sp = byId.get(rec.spotifyId);
        if (!sp) continue;
        if (!sp.mine) {
          // (Someone else's now, say it stopped being collaborative: Spotify won't let it be changed.)
          const note = 'Not yours to change on Spotify any more (it isn’t collaborative now): not synced until it is';
          if (rec.error !== note) {
            rec.error = note;
            await save();
          }
          continue;
        }
        const force = wanted.has(pid);
        // (Spotify's list can lag behind what was just added: a playlist you asked for is read anyway.)
        if (!force && sp.snapshot === rec.snapshot && !rec.writing && !(settled && (await changedHere(pid, rec)))) continue;
        try {
          await syncOne(token, pid, rec, force ? '' : sp.snapshot, { force });
        } catch (err) {
          if (err?.spotify) throw err; // (Spotify's trouble: the whole sync pauses)
          // (Anything else, say this playlist changed here while it was being merged: next round.)
          rec.error = err?.message ?? String(err);
          await save();
        }
      }
      wanted = new Set();
      // Tracks added here without a Spotify version: one looked for (a few a round), so they reach Spotify.
      if (o.findVersion) {
        let n = 0;
        for (const [pid, rec] of Object.entries(state.playlists)) {
          const own = new Set(rec.own ?? []);
          for (const e of (await o.entries(pid)) ?? []) {
            if (n >= 3) break;
            if (e.sid || own.has(e.key) || Date.now() - Date.parse(state.tried[e.key] ?? 0) < LOOK_AGAIN) continue;
            state.tried[e.key] = new Date().toISOString();
            n++;
            await o.findVersion(e.key).catch(() => false);
          }
        }
        if (n) await save();
      }
    } catch (err) {
      await pause(err);
    } finally {
      working = false;
    }
  }

  // ── The background ─────────────────────────────────────────────────────
  let timer = null;
  async function tick() {
    await loaded;
    if (!state.on) return;
    const now = await o.version();
    if (now !== seen) {
      if (seen !== null) {
        changedAt = Date.now();
        pendingSince ||= changedAt;
      }
      seen = now;
    }
    await round();
  }

  /** Brings Spotify playlists in (the first sync, or ones added later), with progress for the page. */
  function startImport(spotifyIds) {
    if (job?.status === 'running') throw new HttpError(409, 'Already bringing playlists in from Spotify');
    job = { status: 'running', total: spotifyIds.length, done: 0, current: '', error: '', startedAt: Date.now() };
    const j = job; // (this one: Start over or a restore may replace it meanwhile)
    one(async () => {
      try {
        const token = await account();
        const list = await syncable(token);
        const byId = new Map(list.map((p) => [p.id, p]));
        for (const id of spotifyIds) {
          if (j.cancel) break;
          const sp = byId.get(id);
          if (!sp) {
            j.done++;
            continue;
          }
          j.current = sp.name;
          if (!pidOf(id)) {
            // (One of that name here that isn't synced: that one, rather than a second.)
            const twin = counterpart(sp, await o.playlists());
            if (twin) {
              await join(token, twin, sp);
              o.changed?.();
            } else await bringIn(token, sp);
          }
          j.done++;
        }
        j.status = j.cancel ? 'cancelled' : 'done';
        lastCheck = Date.now();
      } catch (err) {
        j.status = 'failed';
        j.error = classify(err).message;
      } finally {
        j.current = '';
      }
    });
    return { ...job };
  }

  // ── Turning it on for a library you have (or back on) ────────────────
  /** The base that makes `truth` the source of truth for a first sync (see syncmerge.js). */
  const baseFor = (truth, remote, local) => (truth === 'spotify' ? local.filter((e) => e.sid).map((e) => e.sid) : truth === 'playlister' ? remote : []);

  /** Playlister's playlists, each with the Spotify playlist of the same name (yours), if there is one. */
  async function matches() {
    await loaded;
    const token = await account({ check: false });
    const mineByName = new Map();
    for (const p of await syncable(token)) {
      if (p.mine && !isInbox(p) && !p.name.startsWith('DELETED_') && !mineByName.has(fold(p.name))) mineByName.set(fold(p.name), p);
    }
    // (Each Spotify playlist offered to one playlist here: two "Favorites" here aren't both paired
    // with Spotify's, which would merge them. One synced with another playlist here isn't offered.)
    const taken = new Set(Object.values(state.playlists).map((r) => r.spotifyId));
    const out = [];
    for (const p of await o.playlists()) {
      let sp = state.playlists[p.id] ? null : mineByName.get(fold(p.name));
      if (sp && taken.has(sp.id)) sp = null;
      if (sp) taken.add(sp.id);
      out.push({ id: p.id, name: p.name, tracks: ((await o.entries(p.id)) ?? []).length, match: sp ? { spotifyId: sp.id, name: sp.name, total: sp.total } : null, synced: Boolean(state.playlists[p.id]) });
    }
    return out;
  }

  /** Pairs to be made new on Spotify (`list`: your playlists there): none by a name that's taken, or two by one. */
  async function checkNew(pairs, list) {
    const playlists = new Map((await o.playlists()).map((p) => [p.id, p]));
    const names = new Set();
    for (const pair of pairs) {
      const p = playlists.get(pair.playlistId);
      if (!p || state.playlists[p.id] || (pair.spotifyId && pair.spotifyId !== 'new') || madeBefore(p.id, list)) continue;
      const c = await clash(p.id, p.name, list);
      if (c) throw new HttpError(400, `${clashText(c)}: pair “${p.name}” with it, don’t sync it, or rename it here first, so there aren’t two`);
      if (names.has(fold(p.name))) throw new HttpError(400, `Two playlists here are called “${p.name}”: rename one, or don’t sync it, so Spotify doesn’t get two`);
      names.add(fold(p.name));
    }
  }

  /**
   * What a first sync would do to each pair ({ playlistId, spotifyId | 'new' }), with `truth`:
   * 'spotify', 'playlister' or 'both'. `again`: the pairs sync had, merged both ways (back on).
   * → [{ playlistId, name, spotifyName, here: { add, remove }, there: { add, remove } }] (names, at most 50 each, and counts)
   */
  async function preview({ pairs = [], truth = 'both', again = false } = {}) {
    await loaded;
    const token = await account({ check: again });
    const list = again ? Object.entries(state.playlists).map(([playlistId, r]) => ({ playlistId, spotifyId: r.spotifyId })) : pairs;
    const t = again ? 'both' : truth;
    if (!again) await checkNew(pairs, await syncable(token));
    const playlists = new Map((await o.playlists()).map((p) => [p.id, p]));
    const out = [];
    for (const pair of list) {
      const raw = (await o.entries(pair.playlistId)) ?? [];
      const r = pair.spotifyId && pair.spotifyId !== 'new' ? await readRemote(token, pair.spotifyId) : { remote: [], meta: new Map(), info: null, nulls: 0 };
      // (Again: as last synced, which knows its unlisted tracks. Else: those Spotify doesn't list.)
      const rec = again ? state.playlists[pair.playlistId] : null;
      const unlisted = rec ? unlistedNow(rec, raw, r) : unlistedAtStart(raw, r);
      const local = asMerged(raw, unlisted);
      const m = mergeSync({ base: baseFor(t, r.remote, local), remote: r.remote, local });
      const keptKeys = new Set(m.local.filter((e) => e.key).map((e) => e.key));
      const removedKeys = local.filter((e) => !keptKeys.has(e.key)).map((e) => e.key);
      const diff = (from, to) => {
        const left = new Map();
        for (const x of to) left.set(x, (left.get(x) ?? 0) + 1);
        return from.filter((x) => (left.get(x) > 0 ? (left.set(x, left.get(x) - 1), false) : true));
      };
      const addThere = diff(m.remote, r.remote);
      const removeThere = diff(r.remote, m.remote);
      const names = (await o.titles?.([...addThere, ...m.addedLocal])) ?? new Map();
      const keyNames = (await o.trackTitles?.(removedKeys)) ?? new Map();
      const unlistedNames = (await o.trackTitles?.([...unlisted])) ?? new Map();
      const of = (sid) => names.get(sid) ?? (r.meta.get(sid) ? `${r.meta.get(sid).title} · ${r.meta.get(sid).artist}` : sid);
      const cap = (xs) => ({ count: xs.length, names: xs.slice(0, 50) });
      out.push({
        playlistId: pair.playlistId,
        name: playlists.get(pair.playlistId)?.name ?? '',
        spotifyId: pair.spotifyId,
        spotifyName: r.info?.name ?? (pair.spotifyId === 'new' ? null : ''),
        here: { add: cap(m.addedLocal.map(of)), remove: cap(removedKeys.map((k) => keyNames.get(k) ?? k)) },
        there: { add: cap(addThere.map(of)), remove: cap(removeThere.map(of)) },
        // (Spotify won't list them: kept here, left alone there.)
        unlisted: cap([...unlisted].map((k) => unlistedNames.get(k) ?? k)),
      });
    }
    return out;
  }

  /**
   * Turns sync on for a library you have: { pairs, truth, all, privacy, whenGone } (see preview), or back on
   * ({ again: true }: merged both ways). What the preview showed goes ahead, removals included.
   */
  async function enable({ pairs = [], truth = 'both', again = false, all = false, privacy = 'private', whenGone } = {}) {
    await loaded;
    return one(async () => {
      const token = await account({ adopt: !again });
      const list = again ? [] : await syncable(token);
      if (!again) await checkNew(pairs, list);
      if (again) {
        for (const rec of Object.values(state.playlists)) Object.assign(rec, { base: [], allow: true, held: null });
      } else {
        state.mode = all ? 'all' : 'chosen';
        state.privacy = privacy === 'public' ? 'public' : 'private';
        if (whenGone) state.whenGone = whenGoneOf(whenGone);
        // (Playlists on either side you didn't pair: left alone, even with sync all, which is for
        // playlists made from now on. Not offered later as new either.)
        const pairedThere = new Set(pairs.map((x) => x.spotifyId));
        const pairedHere = new Set(pairs.map((x) => x.playlistId));
        for (const sp of list) if (sp.mine && !pairedThere.has(sp.id)) state.skip[sp.id] = true;
        for (const p of await o.playlists()) if (!pairedHere.has(p.id) && !state.playlists[p.id]) state.skipLocal[p.id] ||= true;
        const playlists = new Map((await o.playlists()).map((p) => [p.id, p]));
        // (One Spotify playlist, one playlist here: two paired with the same one would become each other.)
        const pairedWith = new Map(Object.entries(state.playlists).map(([pid, r]) => [r.spotifyId, pid]));
        for (const pair of pairs) {
          if (!pair.spotifyId || pair.spotifyId === 'new') continue;
          const other = pairedWith.get(pair.spotifyId);
          if (other && other !== pair.playlistId) {
            const names = [other, pair.playlistId].map((id) => `“${playlists.get(id)?.name ?? 'a playlist'}”`).join(' and ');
            throw new HttpError(400, `${names} are both paired with the same Spotify playlist: pair one of them with another, or a new one`);
          }
          pairedWith.set(pair.spotifyId, pair.playlistId);
        }
        for (const pair of pairs) {
          const p = playlists.get(pair.playlistId);
          if (!p || state.playlists[p.id]) continue;
          const raw = (await o.entries(p.id)) ?? [];
          let spotifyId = pair.spotifyId;
          // (Made by an earlier try whose answer was lost: that one.)
          if (!spotifyId || spotifyId === 'new') spotifyId = madeBefore(p.id, list)?.id ?? 'new';
          let r = { remote: [], foreign: false, info: { snapshot: '' }, nulls: 0 };
          if (spotifyId === 'new') {
            const made = await make(token, p);
            spotifyId = made.id;
            r.info.snapshot = made.snapshot;
          } else r = await readRemote(token, spotifyId);
          // (Tracks here Spotify won't list, when it gives empty entries: an export's greyed-out
          // ones. Kept here, left alone there, as the preview said.)
          const unlisted = unlistedAtStart(raw, r);
          const local = asMerged(raw, unlisted);
          state.playlists[p.id] = {
            spotifyId,
            snapshot: '', // (read again on the first sync)
            base: baseFor(spotifyId === pair.spotifyId ? truth : 'playlister', r.remote, local),
            unlisted: [...unlisted],
            nulls: r.nulls,
            foreign: r.foreign,
            name: p.name,
            description: p.description ?? '',
            own: [],
            allow: true,
            createdAt: new Date().toISOString(),
            seen: spotifyId === pair.spotifyId, // (one of your playlists: else just made, maybe not listed yet)
            held: null,
          };
          paired(p.id, spotifyId);
          await save();
        }
      }
      state.on = true;
      state.paused = null;
      await save();
      for (const pid of Object.keys(state.playlists)) wanted.add(pid);
    }).then(() => one(() => round({ checkSpotify: true })).then(view));
  }

  const view = () => ({
    on: state.on,
    mode: state.mode,
    privacy: state.privacy,
    whenGone: whenGoneOf(state.whenGone),
    paused: state.paused ? { kind: state.paused.kind, message: state.paused.message, since: state.paused.since } : null,
    job: job ? { ...job } : null,
    working,
    playlists: Object.fromEntries(
      Object.entries(state.playlists).map(([pid, r]) => [pid, { spotifyId: r.spotifyId, syncedAt: r.syncedAt ?? null, held: r.held ?? null, tracks: r.base.length, error: r.error ?? r.nameNote ?? null }]),
    ),
    offers: Object.entries(state.offers).map(([id, x]) => ({ id, ...x })),
    clashes: Object.entries(state.clashes).map(([id, x]) => ({ id, ...x })),
    gone: Object.entries(state.gone).map(([id, x]) => ({ id, action: 'kept', ...x })),
  });

  return {
    loaded,
    view,
    busy: () => working || job?.status === 'running',
    start() {
      if (timer) return;
      timer = setInterval(() => one(tick).catch(() => {}), EVERY);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
    /**
     * What syncing these Spotify playlists (ids, 20 at most at a time) would leave out or not put in
     * order: [{ id, unavailable, local, episodes }]. unavailable: tracks Spotify won't give (greyed out
     * there, removed from Spotify: they can't come in, a Spotify export has them); local: Spotify's
     * local files (they come in, but Spotify's order isn't changed); episodes (left out). Each
     * playlist read once per version of it.
     */
    async inspect(ids = []) {
      await loaded;
      const token = await account({ check: false });
      const snap = new Map((await syncable(token)).map((p) => [p.id, p.snapshot]));
      const out = [];
      for (const id of ids.map(String).slice(0, 20)) {
        if (!snap.has(id)) continue;
        const key = `${id}:${snap.get(id)}`;
        let found = inspected.get(key);
        if (!found) {
          const items = await spotify.playlistItems(token, id);
          found = {
            unavailable: nullCount(items),
            local: items.filter((i) => i.local).length,
            episodes: items.filter((i) => !i.sid && /^spotify:episode:/.test(i.uri)).length,
          };
          inspected.set(key, found);
          if (inspected.size > 500) inspected.delete(inspected.keys().next().value);
        }
        out.push({ id, ...found });
      }
      return out;
    },
    /** Your Spotify playlists, for choosing which to sync. */
    async choices() {
      await loaded;
      const token = await account({ check: false });
      const synced = new Map(Object.entries(state.playlists).map(([pid, r]) => [r.spotifyId, pid]));
      return (await syncable(token))
        .filter((p) => !isInbox(p) && !p.name.startsWith('DELETED_'))
        .map((p) => ({ id: p.id, name: p.name, total: p.total, mine: p.mine, ownerName: p.ownerName, public: p.public, art: p.art, synced: synced.get(p.id) ?? null }));
    },
    /**
     * Starts syncing: { spotifyIds, all, privacy, whenGone } → the import job (the playlists are brought
     * in, in a folder "Synced from Spotify"). `all`: every playlist, now and later.
     */
    async begin({ spotifyIds = [], all = false, privacy = 'private', whenGone = 'folder' } = {}) {
      await loaded;
      const token = await account();
      // (Your playlists you didn't choose: not offered later as new. Only ones made from now on are.)
      const chosen = new Set(spotifyIds.map(String));
      for (const p of await syncable(token)) if (p.mine && !chosen.has(p.id)) state.skip[p.id] = true;
      state.on = true;
      state.mode = all ? 'all' : 'chosen';
      state.privacy = privacy === 'public' ? 'public' : 'private';
      state.whenGone = whenGoneOf(whenGone);
      state.paused = null;
      await save();
      return startImport(spotifyIds.map(String));
    },
    /** More Spotify playlists brought in (Home's offers, Settings). */
    async add(spotifyIds) {
      await loaded;
      for (const id of spotifyIds) delete state.skip[id];
      return startImport(spotifyIds.map(String));
    },
    /**
     * Not offered again (a Spotify playlist), or notes about ones deleted on Spotify read (`gone`:
     * playlists here, one or a list). `remove`: deleted here too (ones moved to the folder instead,
     * several having gone at once). `clash`: a playlist here Spotify has another of that name of: not synced.
     */
    async dismiss({ spotifyId = '', gone = '', clash: pid = '', remove = false } = {}) {
      await loaded;
      if (pid && state.clashes[pid]) {
        state.skipLocal[pid] = true;
        delete state.clashes[pid];
      }
      if (spotifyId) {
        state.skip[spotifyId] = true;
        delete state.offers[spotifyId];
      }
      const ids = [].concat(gone || []).map(String).filter((id) => state.gone[id]);
      if (remove && ids.length) {
        // (Between rounds, not during one.)
        await one(async () => {
          const here = new Set((await o.playlists()).map((p) => p.id));
          for (const id of ids) if (here.has(id) && !state.playlists[id]) await o.deletePlaylist(id);
          o.changed?.();
        });
      }
      for (const id of ids) delete state.gone[id];
      await save();
    },
    /** Stops syncing a playlist (it stays on both sides, as it is). */
    async drop(pid) {
      await loaded;
      const rec = state.playlists[pid];
      if (!rec) return;
      state.skip[rec.spotifyId] = true;
      state.skipLocal[pid] = rec.spotifyId; // (synced again, it's with that one: see push)
      delete state.playlists[pid];
      await save();
    },
    /**
     * Syncs a Playlister playlist: with the Spotify playlist it was synced with before, or the one of
     * its name, merged both ways; else a new one, made now. → { joined: that playlist's name | '' }
     */
    async push(pid) {
      await loaded;
      return one(async () => {
        const token = await account();
        const p = (await o.playlists()).find((x) => x.id === pid);
        if (!p) throw new HttpError(404, 'There’s no such playlist');
        if (state.playlists[pid]) return { joined: '' };
        const list = await syncable(token);
        const free = (id) => list.find((x) => x.id === id && x.mine && !pidOf(id) && !x.name.startsWith('DELETED_'));
        const c = await clash(pid, p.name);
        const sp = free(state.skipLocal[pid]) ?? madeBefore(pid, list) ?? (c && free(c.id));
        if (sp) await join(token, p, sp);
        else await sendOut(token, p);
        o.changed?.();
        return { joined: sp?.name ?? '' };
      });
    },
    /**
     * Why a playlist here can't be called `name` (`pid`: the one renamed; none: a new one), or '': one
     * that syncs can't take the name of another that does, or of another of your Spotify playlists.
     * By the names last read (every few minutes); the round looks again before it sends anything.
     */
    async nameTaken(pid, name) {
      await loaded;
      if (!state.on) return '';
      const syncs = (id) => Boolean(state.playlists[id]) || (state.mode === 'all' && !state.skipLocal[id]);
      if (!syncs(pid)) return '';
      const key = fold(name);
      const playlists = await o.playlists();
      if (key === fold(playlists.find((p) => p.id === pid)?.name) || key === fold(state.playlists[pid]?.name)) return '';
      if (playlists.some((p) => p.id !== pid && syncs(p.id) && fold(p.name) === key)) return `There’s already a playlist called “${squash(name)}”, and it syncs with Spotify: choose another name`;
      const c = await clash(pid, name);
      if (!c || (c.inbox && !state.playlists[pid])) return ''; // (one of the inbox's name is never sent there)
      return `${clashText(c)}: choose another name`;
    },
    /** Held changes: 'apply' (remove what it would) or 'keep' (nothing removed: both sides' tracks kept). */
    async decide(pid, action) {
      await loaded;
      const rec = state.playlists[pid];
      if (!rec?.held) return;
      if (action === 'apply') rec.allow = true;
      else rec.base = [];
      rec.held = null;
      wanted.add(pid);
      await save();
      one(() => round()).catch(() => {});
    },
    /** Settings: { on, mode, privacy, whenGone }. Off keeps what's synced as it is (on again: both sides merged). */
    async configure(input) {
      await loaded;
      if ('mode' in input) state.mode = input.mode === 'all' ? 'all' : 'chosen';
      if ('privacy' in input) state.privacy = input.privacy === 'public' ? 'public' : 'private';
      if ('whenGone' in input) state.whenGone = whenGoneOf(input.whenGone);
      if (input.on === false) state.on = false;
      if (input.on === true && !state.on) {
        // (Back on after a while off: each playlist merged both ways, nothing removed.)
        for (const rec of Object.values(state.playlists)) rec.base = [];
        state.on = true;
        state.paused = null;
        lastCheck = 0;
      }
      await save();
      return view();
    },
    /** Syncs now (one playlist: read from Spotify even if its list says nothing changed). */
    async now(pid = null) {
      await loaded;
      if (pid) wanted.add(pid);
      else lastCheck = 0;
      if (state.paused) state.paused.next = 0;
      return one(() => round({ checkSpotify: true })).then(view);
    },
    isSynced: (pid) => Boolean(state.playlists[pid]),
    matches,
    preview,
    enable,
    /**
     * Runs `fn` with no sync round or import running meanwhile (Start over, a restore: the library
     * replaced under it would get the old one's changes). An import under way stops first.
     */
    async exclusive(fn) {
      await loaded;
      if (job?.status === 'running') job.cancel = true;
      return one(fn);
    },
    /** For backups: the state as saved (null when sync was never used). */
    async raw() {
      await loaded;
      return state.on || Object.keys(state.playlists).length ? JSON.stringify(state, null, 2) + '\n' : null;
    },
    /** A restore: the backup's state (none: sync off, nothing synced). Checked again from scratch. */
    async restore(json) {
      await loaded;
      // (Who it synced with is kept: the account connected now is asked who it is, and if it's
      // another, the sync pauses rather than take its playlists for yours.)
      state = isObject(json) ? { ...fresh(), ...json, paused: null, accountKey: '' } : fresh();
      for (const rec of Object.values(state.playlists)) rec.restored = true;
      job = null;
      lastCheck = 0;
      await save();
    },
    /** Start over: nothing synced any more (Spotify's playlists stay as they are). */
    async reset() {
      await loaded;
      state = fresh();
      job = null;
      await save();
    },
    _: { round, tick, state: () => state, syncOne },
  };
}
