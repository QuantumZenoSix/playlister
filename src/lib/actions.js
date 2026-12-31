import { store } from './store.svelte.js';
import { player, playerHooks, canPlayFrom, isPlayable, playableSources, spotifyPlayback } from './player.svelte.js';
import { jobs } from './jobs.svelte.js';
import { selection } from './selection.svelte.js';
import { ui, ask, openMenu, pickPath, searchLinks, searchOnYouTube } from './ui.svelte.js';
import { toast, toastAfterReload } from './toast.svelte.js';
import { undoable } from './undo.js';
import { api, download } from './api.js';
import {
  bandcampBlocked,
  bandcampReason,
  searchUrl,
  soundcloudBlocked,
  soundcloudReason,
  soundcloudSet,
  sourceHref,
  sourceMeta,
  spotifyBlocked,
  spotifyReason,
  spotifyTrackId,
  youtubeBlocked,
  youtubeReason,
} from './sources.js';
import { soundCloudSetTracks } from './engines.js';
import { spotifyNow } from './spotifynow.svelte.js';
import { copyText, dirname, fmtCount, fmtWait, playlistHref } from './util.js';
import { artistHref } from './names.js';
import { linkCheck } from './linkcheck.svelte.js';

const report = (err) => toast(err.message, 'error');
const named = (t) => `“${t.title || 'Untitled'}”`;
const plural = (n, word, many = `${word}s`) => `${fmtCount(n)} ${n === 1 ? word : many}`;
const listName = (id) => `“${store.playlistName(id)}”`;
/** A playlist's name in a toast, as a link to it: spread into a message given as parts (see Toasts). */
const listLink = (id) => ['“', { text: store.playlistName(id), href: playlistHref(id) }, '”'];
const AUDIO = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|weba|webm|mp4|m4v)$/i;

export const openSettings = () => (ui.settings = true);
export const openStartOver = () => (ui.startOver = true);

/** Opens a menu below an element, or at the pointer for a right-click event. (`opts`: openMenu's.) */
function show(where, items, opts) {
  if (where instanceof Event) {
    where.preventDefault();
    where.stopPropagation();
    openMenu({ x: where.clientX, y: where.clientY }, items, opts);
  } else openMenu(where, items, opts);
}

// ── Track dialogs ────────────────────────────────────────────────────────

export const editTrack = (track) => (ui.track = { mode: 'edit', track });

/** The track dialog for a new track, optionally prefilled and added to a playlist. */
export const newTrack = ({ playlistId = null, draft = {}, note = '', origin = null } = {}) =>
  (ui.track = { mode: 'new', playlistId, draft, note, origin });

export const openBatch = (opts) => (ui.batch = opts);

// ── Local files ──────────────────────────────────────────────────────────

/** Mapped paths are relative to the music folder unless they start with / or ~ (or are file:// URLs). */
const isRelative = (p) => Boolean(p) && !/^(\/|~|file:)/.test(p);

/** Picks the file for a track (starts where its file is, or in the best-matching folder). */
export function browseLocalFile(track = null, current = track?.local) {
  const rel = isRelative(current) ? current : null;
  return pickPath({
    mode: 'file',
    scope: 'music',
    show: 'audio',
    title: track ? 'Choose local file' : 'Choose a local file',
    track: track?.id ? track : null,
    start: rel == null ? null : dirname(rel),
    selected: rel,
  });
}

export async function chooseLocalFile(track) {
  const file = await browseLocalFile(track);
  if (file == null || file === track.local) return;
  try {
    await store.updateTrack(track.id, { local: file });
    toast(`Linked ${named(track)} to a local file`);
  } catch (err) {
    report(err);
  }
}

export const unlinkLocalFile = (track) => removeLinks([track], 'local');

/** When a file/link is already in the library, offer that track instead of a duplicate. */
async function offerExisting(existing, playlistId) {
  const inList = playlistId && store.listById.get(playlistId)?.ids.includes(existing.id);
  if (!playlistId || inList) {
    toast(inList ? [`${named(existing)} is already in `, ...listLink(playlistId)] : `${named(existing)} is already in your library`);
    return;
  }
  const ok = await ask({
    title: 'Already in your library',
    message: `This is ${named(existing)}${existing.artist ? ` by ${existing.artist}` : ''}. Add it to ${listName(playlistId)}?`,
    confirm: 'Add to playlist',
  });
  if (ok) await addTracks(playlistId, [existing.id]);
}

/** One file → the track dialog (details filled in from its tags); several → the batch review. */
export async function addLocalPaths(paths, playlistId = null) {
  if (!paths?.length) return;
  if (paths.length > 1) {
    return openBatch({ title: `Add ${plural(paths.length, 'local file')}`, playlistId, paths, origin: 'local' });
  }
  try {
    const [found] = await api('/inspect/local', { method: 'POST', body: { paths } });
    if (found.error) return toast(found.error, 'error');
    if (found.existing) return offerExisting(found.existing, playlistId);
    const { title, artist, album, duration, local } = found;
    newTrack({
      playlistId,
      origin: 'local',
      draft: { title, artist, album, duration, local },
      note:
        found.from === 'tags'
          ? 'Filled in from the file’s tags. Change anything you like, then Save.'
          : 'Guessed from the file name and folders. Change anything you like, then Save.',
    });
  } catch (err) {
    report(err);
  }
}

export async function addFromLocal(playlistId = null) {
  const paths = await pickPath({
    mode: 'file',
    multiple: true,
    scope: 'music',
    show: 'audio',
    title: 'Add local files',
    subtitle: 'Click files to select them (Shift for a range), or “Select all” for a whole album.',
  });
  if (paths?.length) await addLocalPaths(paths, playlistId);
}

// ── Links (Spotify / YouTube / Bandcamp / SoundCloud) ────────────────────

const LINK_PROMPTS = {
  spotify: {
    title: 'Add from Spotify',
    message: 'Paste a Spotify link to a track, album or playlist (Share → Copy link). Albums and playlists add every track.',
    placeholder: 'https://open.spotify.com/track/…',
  },
  youtube: {
    title: 'Add from YouTube',
    message: 'Paste a YouTube video link. Its title and channel are used to suggest the details.',
    placeholder: 'https://www.youtube.com/watch?v=…',
  },
  bandcamp: {
    title: 'Add from Bandcamp',
    message: 'Paste a Bandcamp track or album link. Albums add every track.',
    placeholder: 'https://artist.bandcamp.com/track/…',
  },
  soundcloud: {
    title: 'Add from SoundCloud',
    message: 'Paste a SoundCloud track or set link (Share → Copy link). Sets add every track.',
    placeholder: 'https://soundcloud.com/artist/track',
  },
};
const ORIGIN = { spotify: 'spotify_link', youtube: 'youtube', bandcamp: 'bandcamp', soundcloud: 'soundcloud' };

/** Looks up a link: one track → the track dialog; an album/playlist → the batch review. */
export async function addLinkUrl(url, playlistId = null) {
  toast('Looking up the link…');
  try {
    const r = await api(`/inspect/link?url=${encodeURIComponent(url)}`);
    const origin = ORIGIN[r.source];
    // A SoundCloud set: its tracks come from SoundCloud's player (the link details don't list them).
    if (r.source === 'soundcloud' && r.kind === 'set') {
      const { tracks, total } = await soundCloudSetTracks(r.url, { name: r.name });
      if (!tracks.length) return toast('SoundCloud’s player didn’t list any tracks for that set', 'error');
      if (tracks.length < total) {
        toast(`SoundCloud’s player only gave the details of ${tracks.length} of the set’s ${total} tracks: the others may be private or removed`, 'wait', { duration: 10_000 });
      }
      const rows = (await api('/inspect/existing', { method: 'POST', body: { tracks } }).catch(() => null))?.tracks ?? tracks;
      return openBatch({ title: `Add set “${r.name}”`, playlistId, items: rows, origin });
    }
    if (r.tracks.length === 1) {
      const t = r.tracks[0];
      if (t.existing) return offerExisting(t.existing, playlistId);
      const { existing, ...draft } = t;
      newTrack({
        playlistId,
        origin,
        draft,
        note: `Filled in from ${sourceMeta(r.source).label}. Change anything you like, then Save.`,
      });
    } else {
      openBatch({ title: `Add ${r.kind} “${r.name}”`, playlistId, items: r.tracks, origin });
    }
  } catch (err) {
    report(err);
  }
}

/**
 * Links a track to SoundCloud (undoable). SoundCloud has no search Playlister can use, so this asks
 * for the track's link, with a search on SoundCloud (a new tab) to find it.
 */
export async function findOnSoundCloud(track) {
  const href = searchUrl('soundcloud', track);
  const url = await ask({
    title: track.soundcloud ? 'Change the SoundCloud link' : 'Link to SoundCloud',
    message: `Paste the SoundCloud link of “${track.title}”: the track’s page, or Share → Copy link on SoundCloud.`,
    link: href ? { href, label: `Search SoundCloud for “${`${track.artist ?? ''} ${track.title ?? ''}`.trim()}”` } : null,
    value: track.soundcloud ?? '',
    placeholder: sourceMeta('soundcloud').placeholder,
    confirm: 'Link it',
  });
  if (!url || url === track.soundcloud) return;
  if (soundcloudSet(url)) return toast('That’s a SoundCloud set: paste the link of one of its tracks', 'error');
  const before = track.soundcloud ?? '';
  try {
    await store.updateTrack(track.id, { soundcloud: url });
    undoable(`Linked ${named(track)} to SoundCloud`, () => store.updateTrack(track.id, { soundcloud: before }));
  } catch (err) {
    report(err);
  }
}

/** Searches `source` (youtube | bandcamp) in-page for a track and saves the pick as its link (undoable). */
async function findOn(source, track) {
  const pick = await searchLinks(source, {
    query: `${track.artist ?? ''} ${track.title ?? ''}`.trim(),
    track: { title: track.title, artist: track.artist, album: track.album },
  });
  if (!pick || pick.url === track[source]) return;
  const before = track[source] ?? '';
  try {
    await store.updateTrack(track.id, { [source]: pick.url });
    undoable(`Linked ${named(track)} to “${pick.title}”`, () => store.updateTrack(track.id, { [source]: before }));
  } catch (err) {
    report(err);
  }
}

export const findOnYouTube = (track) => findOn('youtube', track);
playerHooks.findOnYouTube = findOnYouTube; // (the player's "Find another video")
export const findOnBandcamp = (track) => findOn('bandcamp', track);
export const findOnSpotify = (track) => withSpotifyKey(() => findOn('spotify', track));

/** Runs `fn` once there's a Spotify API key (asking for one, with the steps, if not). */
export function withSpotifyKey(fn) {
  if (store.info.spotifyApi?.configured) return fn();
  ui.spotifyConnect = { need: 'key', then: fn };
}

/** Sets up Spotify (key, then account), e.g. from the welcome screen or Settings. */
export const setUpSpotify = (need = null) => (ui.spotifyConnect = { need });

/** Search YouTube / Bandcamp, pick a result, then review its details before adding it. */
export async function addFromSearch(source, playlistId = null) {
  if (source === 'spotify' && !store.info.spotifyApi?.configured) return withSpotifyKey(() => addFromSearch(source, playlistId));
  const pick = await searchLinks(source, { query: '' });
  if (pick) await addLinkUrl(pick.url, playlistId);
}
export const addFromYouTubeSearch = (playlistId = null) => addFromSearch('youtube', playlistId);

export async function addFromLink(source, playlistId = null) {
  const url = await ask({ ...LINK_PROMPTS[source], value: '', confirm: 'Look it up' });
  if (url) await addLinkUrl(url, playlistId);
}

// ── What you're playing on Spotify ───────────────────────────────────────

/** "Add “Song” to this playlist" for what's playing on Spotify, unless it's already there. */
function nowPlayingItem(playlistId) {
  // Not connected yet (but Spotify is set up): offer to connect, right where it's wanted.
  if (store.info.spotifyApi?.configured && !store.info.spotifyUser?.connected) {
    return {
      label: 'Add what you’re playing on Spotify…',
      hint: 'Connect your Spotify account first (once)',
      icon: 'spotify',
      run: () => setUpSpotify('account'),
    };
  }
  const now = spotifyNow.current;
  if (!now?.track) return null;
  const t = now.track;
  const ids = playlistId ? (store.listById.get(playlistId)?.ids ?? []) : store.tracks.map((x) => x.id);
  if (ids.some((id) => id === now.libraryId || spotifyTrackId(store.byId.get(id)?.spotify) === t.id)) return null;
  return {
    label: `Add “${t.title}” to ${playlistId ? 'this playlist' : 'your library'}`,
    hint: `${t.artist} · ${now.playing ? 'playing now on Spotify' : 'last played on Spotify'}`,
    icon: 'spotify',
    run: () => addNowPlaying(playlistId, now),
  };
}

async function addNowPlaying(playlistId, now) {
  const t = now.track;
  const existing = now.libraryId && store.byId.get(now.libraryId);
  if (existing) return playlistId ? addTracks(playlistId, [existing.id]) : toast(`${named(existing)} is already in your library`);
  const before = [...(store.listById.get(playlistId)?.ids ?? [])];
  try {
    await store.createTrack({
      title: t.title,
      artist: t.artist,
      album: t.album,
      duration: t.duration,
      spotify: t.url,
      origin: 'spotify_link',
      playlistId,
    });
    if (!playlistId) return toast(`Added “${t.title}” to your library`);
    const after = [...(store.listById.get(playlistId)?.ids ?? [])];
    undoable([`Added “${t.title}” to `, ...listLink(playlistId)], () => store.setEntries(playlistId, before, after));
  } catch (err) {
    report(err);
  }
}

/** Connects your Spotify account: off to Spotify's sign-in page, which sends you back here. */
export async function connectSpotifyAccount() {
  try {
    const { url } = await api('/spotify/account/start', { method: 'POST', body: { port: location.port || '80', origin: location.origin } });
    location.href = url;
  } catch (err) {
    report(err);
  }
}

export async function disconnectSpotifyAccount() {
  try {
    await api('/spotify/account', { method: 'DELETE' });
    await store.refresh();
    toast('Your Spotify account is disconnected');
  } catch (err) {
    report(err);
  }
}

/**
 * Where to come back to after Spotify's sign-in page, choosing playlists to sync (SyncPicker):
 * 'welcome-sync', 'start-over-sync' or 'sync-setup:<its mode>'. Good for 15 minutes: a sign-in you gave up
 * on doesn't reopen Start over the next time you connect.
 */
const RESUME = 'playlister:resume';
export function rememberResume(where) {
  try {
    sessionStorage.setItem(RESUME, `${where}|${Date.now()}`);
  } catch {}
}
export function peekResume() {
  try {
    const [where, at] = (sessionStorage.getItem(RESUME) ?? '').split('|');
    if (where && Date.now() - Number(at) < 15 * 60_000) return where;
    sessionStorage.removeItem(RESUME);
  } catch {}
  return null;
}
export function forgetResume() {
  try {
    sessionStorage.removeItem(RESUME);
  } catch {}
}

/**
 * Where you were before Spotify's sign-in page, if it was choosing playlists to sync: Start over or
 * the sync's setup opens there again (the welcome screen looks for its own). → whether it was
 */
function resumeAfterSignIn() {
  const where = peekResume();
  if (where && where !== 'welcome-sync') forgetResume();
  if (where === 'start-over-sync') ui.startOver = { mode: 'sync' };
  else if (where?.startsWith('sync-setup:')) ui.syncSetup = { mode: where.slice('sync-setup:'.length) };
  return Boolean(where);
}

/** Back from Spotify's sign-in page (?code=…&state=… or ?error=…): finish connecting. */
export async function finishSpotifySignIn() {
  const q = new URLSearchParams(location.search);
  const clean = () => history.replaceState(null, '', location.pathname + location.hash);
  if (q.has('spotify-connected')) {
    // Finished on 127.0.0.1 and sent back to the address you use (browser storage is per address).
    const name = q.get('spotify-connected');
    clean();
    if (resumeAfterSignIn()) return toast(`Connected to Spotify${name ? ` as ${name}` : ''}: choose the playlists to sync`);
    return toast(`Connected to Spotify${name ? ` as ${name}` : ''}: Add track now offers what you're playing`);
  }
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return;
  if (q.has('error')) {
    clean();
    forgetResume();
    return toast(q.get('error') === 'access_denied' ? 'Spotify account not connected (you said no)' : `Spotify sign-in failed: ${q.get('error')}`, 'error');
  }
  try {
    const { name, origin } = await api('/spotify/account/finish', { method: 'POST', body: { code: q.get('code'), state: q.get('state') } });
    const message = `Connected to Spotify${name ? ` as ${name}` : ''}: Add track now offers what you're playing`;
    if (origin && origin !== location.origin) {
      // Back to the address you were using (it has your layout and preferences).
      return location.replace(`${origin}/?spotify-connected=${encodeURIComponent(name ?? '')}${location.hash}`);
    }
    clean();
    await store.refresh();
    if (resumeAfterSignIn()) return toast(`Connected to Spotify${name ? ` as ${name}` : ''}: choose the playlists to sync`);
    toast(message);
  } catch (err) {
    clean();
    report(err);
  }
}

export const addMenuItems = (playlistId = null) => [
  ...[nowPlayingItem(playlistId)].filter(Boolean),
  { label: 'Search YouTube…', icon: 'search', run: () => addFromSearch('youtube', playlistId) },
  { label: 'Search Spotify…', icon: 'search', run: () => addFromSearch('spotify', playlistId) },
  { label: 'Search Bandcamp…', icon: 'search', run: () => addFromSearch('bandcamp', playlistId) },
  { label: 'Local files…', icon: 'drive', run: () => addFromLocal(playlistId) },
  { label: 'Spotify link…', icon: 'spotify', run: () => addFromLink('spotify', playlistId) },
  { label: 'YouTube link…', icon: 'youtube', run: () => addFromLink('youtube', playlistId) },
  { label: 'Bandcamp link…', icon: 'bandcamp', run: () => addFromLink('bandcamp', playlistId) },
  { label: 'SoundCloud link…', icon: 'soundcloud', run: () => addFromLink('soundcloud', playlistId) },
  '-',
  { label: 'Type in the details…', icon: 'edit', run: () => newTrack({ playlistId, origin: 'manual' }) },
];

export async function openAddMenu(where, playlistId = null) {
  // What's playing on Spotify goes first. Asked again in the background (it usually was already,
  // on hover); only when Spotify hasn't answered yet at all does the menu wait for it, briefly.
  if (store.info.spotifyUser?.connected) {
    const asked = spotifyNow.refresh();
    if (!spotifyNow.known) await Promise.race([asked, new Promise((r) => setTimeout(r, 400))]);
  }
  show(where, addMenuItems(playlistId));
}

/** Files dragged from the desktop or a link dragged from another tab. */
export async function handleExternalDrop(dt, playlistId = null) {
  const files = [...(dt.files ?? [])];
  if (files.length) {
    const audio = files.filter((f) => AUDIO.test(f.name));
    if (!audio.length) return toast('Only audio files can be dropped here', 'error');
    try {
      const { files: matched } = await api('/inspect/dropped', {
        method: 'POST',
        body: { files: audio.map((f) => ({ name: f.name, size: f.size })) },
      });
      const paths = matched.filter((m) => m.local).map((m) => m.local);
      const missing = matched.filter((m) => !m.local);
      if (missing.length) {
        toast(
          `${plural(missing.length, 'file')} ${missing.length === 1 ? 'isn’t' : 'aren’t'} in your local music folder (${store.info.musicDir}): ${missing
            .slice(0, 3)
            .map((m) => m.name)
            .join(', ')}${missing.length > 3 ? ', …' : ''}`,
          'error',
        );
      }
      await addLocalPaths(paths, playlistId);
    } catch (err) {
      report(err);
    }
    return;
  }
  const url = (dt.getData('text/uri-list') || dt.getData('text/plain') || '')
    .split(/\r?\n/)
    .find((l) => l && !l.startsWith('#'));
  if (url) await addLinkUrl(url.trim(), playlistId);
}

// ── Playlist contents (undoable) ─────────────────────────────────────────

export async function addTracks(playlistId, trackIds) {
  const before = [...(store.listById.get(playlistId)?.ids ?? [])];
  try {
    const { added } = await store.addToPlaylist(playlistId, trackIds);
    if (!added) return toast([trackIds.length === 1 ? 'Already in ' : 'All already in ', ...listLink(playlistId)]);
    const after = [...(store.listById.get(playlistId)?.ids ?? [])];
    const skipped = trackIds.length - added;
    undoable(
      [`Added ${plural(added, 'track')} to `, ...listLink(playlistId), skipped ? ` (${fmtCount(skipped)} already there)` : ''],
      () => store.setEntries(playlistId, before, after),
    );
  } catch (err) {
    report(err);
  }
}

/** Removes the entries at 0-based `positions` (duplicates of a track elsewhere stay). */
export async function removeAt(playlistId, positions) {
  const ids = [...(store.listById.get(playlistId)?.ids ?? [])];
  const drop = new Set(positions);
  const next = ids.filter((_, i) => !drop.has(i));
  selection.clear();
  try {
    await store.setEntries(playlistId, next, ids);
    undoable([`Removed ${plural(ids.length - next.length, 'track')} from `, ...listLink(playlistId)], () =>
      store.setEntries(playlistId, ids, next),
    );
  } catch (err) {
    report(err);
  }
}

/** Moves the entries at 0-based `positions` to the end of another playlist (tracks already there just leave this one). */
export async function moveToPlaylist(playlistId, positions, target) {
  const idsOf = (id) => [...(store.listById.get(id)?.ids ?? [])];
  const from = idsOf(playlistId);
  const before = idsOf(target);
  selection.clear();
  try {
    const { moved, added } = await store.moveToPlaylist(playlistId, target, positions, from);
    const left = idsOf(playlistId);
    const after = idsOf(target);
    const skipped = moved - added;
    undoable(
      [`Moved ${plural(moved, 'track')} to `, ...listLink(target), skipped ? ` (${fmtCount(skipped)} already there)` : ''],
      async () => {
        // (Back here first: if the other playlist has changed since, the tracks are in both, not lost.)
        await store.setEntries(playlistId, from, left);
        if (added) await store.setEntries(target, before, after);
      },
    );
  } catch (err) {
    report(err);
  }
}

/** Takes a track out of a playlist (every copy of it there), with 10 s to undo. */
export async function removeFromPlaylist(playlistId, trackId) {
  const ids = [...(store.listById.get(playlistId)?.ids ?? [])];
  const next = ids.filter((id) => id !== trackId);
  if (next.length === ids.length) return;
  if (playlistId === store.currentList?.id) selection.clear();
  try {
    await store.setEntries(playlistId, next, ids);
    const what = store.byId.get(trackId)?.title;
    undoable([`Removed ${what ? `“${what}”` : 'the track'} from `, ...listLink(playlistId)], () => store.setEntries(playlistId, ids, next), {
      duration: 10_000,
    });
  } catch (err) {
    report(err);
  }
}

/**
 * Moves the entries at 0-based `positions` so they land before index `target` (in the current
 * order). The selection becomes the moved entries; `select: false` leaves it on the tracks it was
 * on, wherever they are now (moving one track while others are picked).
 */
export async function moveTo(playlistId, positions, target, { select = true } = {}) {
  const ids = [...(store.listById.get(playlistId)?.ids ?? [])];
  const moving = [...new Set(positions)].sort((a, b) => a - b);
  const order = ids.map((_, i) => i).filter((i) => !moving.includes(i)); // old indexes, in their new order
  const at = Math.max(0, Math.min(order.length, target - moving.filter((i) => i < target).length));
  order.splice(at, 0, ...moving);
  const rest = order.map((i) => ids[i]);
  if (rest.every((t, i) => t === ids[i])) return null;
  // (Picked by their places in the new order, which the list takes on just below: their tracks are said.)
  const trackAt = (p) => rest[p - 1] ?? null;
  if (select) selection.set(moving.map((_, k) => at + k + 1), trackAt);
  else if (playlistId === store.currentList?.id && selection.size) {
    const now = new Map(order.map((old, n) => [old + 1, n + 1])); // 1-based: old → new
    selection.set([...selection.keys].map((p) => now.get(p)).filter(Boolean), trackAt);
  }
  const block = moving.map((i) => ids[i]);
  try {
    await store.setEntries(playlistId, rest, ids);
    undoable(`Moved ${plural(block.length, 'track')}`, () => store.setEntries(playlistId, ids, rest));
  } catch (err) {
    report(err);
  }
}

/** "Move to top" / "Move to bottom" for the entries at 0-based `positions` (those that would move them). */
export function moveEndItems(playlistId, positions, opts) {
  const last = (store.listById.get(playlistId)?.ids.length ?? 1) - 1;
  const sorted = [...positions].sort((a, b) => a - b);
  const atTop = sorted.every((p, i) => p === i);
  const atBottom = sorted.every((p, i, a) => p === last - (a.length - 1 - i));
  return [
    ...(atTop ? [] : [{ label: 'Move to top', icon: 'up', run: () => moveTo(playlistId, positions, 0, opts) }]),
    ...(atBottom ? [] : [{ label: 'Move to bottom', icon: 'down', run: () => moveTo(playlistId, positions, last + 1, opts) }]),
  ];
}

/**
 * Reordering a playlist by hand (a phone has no dragging rows around otherwise): the playlist in
 * its own order (no sort, search or filters), each track with a ≡ handle to drag, a tap picking
 * several to move together, and the bar at the bottom moving them to the top or bottom.
 */
export function startReorder(playlistId) {
  const go = () => {
    store.sort = null;
    store.clearFilters();
    selection.clear();
    ui.reorder = playlistId;
  };
  if (store.currentList?.id === playlistId) return go();
  window.addEventListener('hashchange', go, { once: true }); // (after App's, which ends any reordering)
  location.hash = playlistHref(playlistId);
}

export function endReorder() {
  ui.reorder = null;
  selection.clear();
}

export async function confirmDeleteTracks(tracks) {
  const n = tracks.length;
  const ok = await ask({
    title: n === 1 ? 'Delete this track?' : `Delete ${plural(n, 'track')}?`,
    message:
      n === 1
        ? `${named(tracks[0])} will be removed from your library and every playlist it’s in. Your files aren’t touched.`
        : `They’ll be removed from your library and every playlist. Your files aren’t touched.`,
    confirm: 'Delete',
    danger: true,
  });
  if (!ok) return false;
  try {
    await store.deleteTracks(tracks.map((t) => t.id));
    if (tracks.some((t) => t.id === player.currentId)) player.close();
    // (Out of the queue too: it counted them, and reordering it went by the wrong places.)
    const gone = new Set(tracks.map((t) => t.id));
    if (player.upNext.some((q) => gone.has(q.id))) player.upNext = player.upNext.filter((q) => !gone.has(q.id));
    selection.clear();
    toast(n === 1 ? 'Track deleted' : `${plural(n, 'track')} deleted`);
    return true;
  } catch (err) {
    report(err);
    return false;
  }
}

// ── Playlists ────────────────────────────────────────────────────────────

/**
 * Creates a playlist (optionally in a folder, with tracks, or with entries moved out of another:
 * `move`: { from, positions }). Navigates to it unless tracks were put in it.
 */
export async function promptNewPlaylist({ trackIds = null, move = null, folderId = '' } = {}) {
  const name = await ask({ title: 'New playlist', value: '', placeholder: 'Playlist name', confirm: 'Create' });
  if (!name) return null;
  try {
    const { id } = await store.createPlaylist({ name, folderId });
    if (move) await moveToPlaylist(move.from, move.positions, id);
    else if (trackIds?.length) await addTracks(id, trackIds);
    else location.hash = playlistHref(id);
    return id;
  } catch (err) {
    report(err);
    return null;
  }
}

/**
 * Renames a playlist or folder in place: in the playlist header if it's the one open, else in its
 * sidebar row if that's showing, else (in a closed folder, or the sidebar put away) in a prompt.
 */
export function startRename(kind, id) {
  const row = document.querySelector(`.sidebar [data-key="${kind}:${id}"]`);
  if (kind === 'playlist' && store.currentList?.id === id) ui.renaming = { kind, id, where: 'hero' };
  else if (row && row.offsetParent !== null) ui.renaming = { kind, id, where: 'sidebar' };
  else return kind === 'playlist' ? renamePlaylist(id) : renameFolder(id);
}

/** Saves a name edited in place. */
export async function saveName(kind, id, name) {
  ui.renaming = null;
  try {
    if (kind === 'playlist') await store.updatePlaylist(id, { name });
    else await store.renameFolder(id, name);
  } catch (err) {
    report(err);
  }
}

async function renamePlaylist(id) {
  const current = store.playlistName(id);
  const name = await ask({ title: 'Rename playlist', value: current, placeholder: 'Playlist name', confirm: 'Rename' });
  if (!name || name === current) return;
  try {
    await store.updatePlaylist(id, { name });
  } catch (err) {
    report(err);
  }
}

async function editDescription(id) {
  const value = await ask({
    title: 'Playlist description',
    value: store.listById.get(id)?.description ?? '',
    placeholder: 'What’s this playlist about?',
    confirm: 'Save',
    allowEmpty: true,
  });
  if (value == null) return;
  try {
    await store.updatePlaylist(id, { description: value });
  } catch (err) {
    report(err);
  }
}

async function duplicatePlaylist(id) {
  try {
    const { id: copy } = await store.duplicatePlaylist(id);
    location.hash = playlistHref(copy);
    toast(['Duplicated ', ...listLink(id)]);
  } catch (err) {
    report(err);
  }
}

export async function deletePlaylists(ids) {
  const one = ids.length === 1;
  const n = one ? (store.listById.get(ids[0])?.ids.length ?? 0) : 0;
  const ok = await ask({
    title: one ? `Delete ${listName(ids[0])}?` : `Delete ${plural(ids.length, 'playlist')}?`,
    message: one
      ? n
        ? `Its ${plural(n, 'track')} stay in your library.`
        : 'This playlist is empty.'
      : 'Their tracks stay in your library.',
    confirm: one ? 'Delete playlist' : 'Delete playlists',
    danger: true,
  });
  if (!ok) return;
  try {
    await store.deletePlaylists(ids);
    if (store.view.kind === 'playlist' && ids.includes(store.view.id)) location.hash = '#/';
    toast(one ? 'Playlist deleted' : `${plural(ids.length, 'playlist')} deleted`);
  } catch (err) {
    report(err);
  }
}

/**
 * Auto-link YouTube or Spotify: searches the platform in the background for tracks without a link,
 * then you review the matches (clear / unsure) before anything is saved.
 * target: { playlistId } | { trackIds } | { all: true }.
 */
export async function autoLinkSource(source, target, { confirm = true } = {}) {
  const label = sourceMeta(source).label;
  if (jobs.current?.status === 'running') {
    return toast(`Already searching ${sourceMeta(jobs.current.source).label} for ${jobs.current.label}`, 'error');
  }
  if (source === 'spotify' && !store.info.spotifyApi?.configured) {
    // The key is only needed here, so ask for it now (with the steps), then carry on.
    ui.spotifyConnect = { need: 'key', then: () => autoLinkSource(source, target, { confirm }) };
    return;
  }
  const ids = target.playlistId
    ? (store.listById.get(target.playlistId)?.ids ?? [])
    : (target.trackIds ?? store.tracks.map((t) => t.id));
  const tracks = [...new Set(ids)].map((id) => store.byId.get(id)).filter(Boolean);
  const where = target.playlistId ? `in ${listName(target.playlistId)}` : target.trackIds ? 'selected' : 'in your library';
  const missing = tracks.filter((t) => !t[source]).length;
  // Spotify also looks for another version of tracks it won't play, after checking any linked
  // tracks that haven't been checked yet; YouTube for another video of tracks whose video won't
  // play here.
  const isBlocked = source === 'spotify' ? spotifyBlocked : source === 'youtube' ? youtubeBlocked : () => false;
  const blocked = tracks.filter(isBlocked).length;
  const unchecked = source === 'spotify' ? tracks.filter((t) => t.spotify && !t.spotify_status).length : 0;
  if (!missing && !blocked && !unchecked) {
    return toast(source === 'spotify' ? `Every track ${where} already plays on Spotify` : `Every track ${where} already has a ${label} link`);
  }
  const why = missing && blocked ? `without a link or that ${label} won’t play` : blocked ? `that ${label} won’t play` : 'without a link';
  // Did the service ask for a long wait (Spotify's can last a day)? Then nothing new can be
  // searched until it's over, but results remembered from earlier searches still can be used.
  const wait = await api('/limits', { background: true }).then(
    (r) => r.limits.find((l) => l.service === label && l.seconds > 30 * 60)?.seconds ?? 0,
    () => 0,
  );
  const paused = wait ? `${label} asked Playlister to wait ${fmtWait(wait)} before searching it again` : '';
  let fresh = false; // search again, ignoring earlier results
  let asked = false;
  const cur = jobs.current;
  if (cur?.pending && cur.source === source && sameTarget(cur, target)) {
    // Matches from the last search for these tracks are waiting: review those instead?
    const choice = await ask({
      title: `${label} matches already found`,
      message: paused
        ? `Your last ${label} search for ${cur.label} found ${plural(cur.pending, 'match', 'matches')} you haven’t reviewed yet. Review those? Searching again has to wait: ${paused}.`
        : `Your last ${label} search for ${cur.label} found ${plural(cur.pending, 'match', 'matches')} you haven’t reviewed yet. Review those, or search again from scratch?`,
      confirm: 'Review them',
      alt: paused ? undefined : 'Search again',
    });
    if (choice === true) return openReview();
    if (choice !== 'alt') return;
    fresh = asked = true;
  }
  // Other matches waiting for review get replaced in the review list, but aren't lost.
  const other =
    cur?.pending && !fresh
      ? ` (The ${plural(cur.pending, `${sourceMeta(cur.source).label} match`, `${sourceMeta(cur.source).label} matches`)} for ${cur.label} waiting for review ${cur.pending === 1 ? 'stays' : 'stay'} saved: auto-link those tracks again to get ${cur.pending === 1 ? 'it' : 'them'} back.)`
      : '';
  if (!fresh) {
    // Tracks searched before (and not changed since): use those results, or search again?
    const remembered = await api(`/autolink/remembered?source=${source}`).then(
      (r) => new Set(r.ids),
      () => new Set(),
    );
    const searchIds = tracks.filter((t) => !t[source] || isBlocked(t)).map((t) => t.id);
    const reused = searchIds.filter((id) => remembered.has(id)).length;
    if (paused && !reused) {
      return toast(
        `${paused} (it does that when an app asks too often). Auto-link ${label} again after that; YouTube and Bandcamp work as usual.`,
        'wait',
        { duration: 12_000 },
      );
    }
    if (reused && confirm) {
      const total = missing + blocked;
      const rest = total - reused;
      const already = `${label} was already searched for ${reused === total ? `all ${plural(total, 'track')}` : `${fmtCount(reused)} of the ${plural(total, 'track')}`} ${where} ${why}.`;
      const choice = await ask({
        title: 'Results already found',
        message: paused
          ? `${already} Use those results now? ${paused}${rest ? `, so the other ${fmtCount(rest)} can only be searched after that` : ''}. You review the matches before anything is saved.${other}`
          : `${already} Use those results (instant${rest ? `; the other ${fmtCount(rest)} are searched` : ''}), or search everything again? Either way you review the matches before anything is saved.${other}`,
        confirm: 'Use previous results',
        alt: paused ? undefined : 'Search again',
      });
      if (!choice) return;
      fresh = choice === 'alt';
      asked = true;
    }
  }
  if (confirm && !asked) {
    const secs = (missing + blocked) * (source === 'spotify' ? 0.6 : source === 'bandcamp' ? 1.8 : 1.2) + unchecked * 0.35;
    const mins = Math.max(1, Math.round(secs / 60));
    const lines = [];
    if (missing + blocked) lines.push(`Searches ${label} for the ${plural(missing + blocked, 'track')} ${where} ${why}.`);
    if (unchecked) {
      lines.push(
        lines.length
          ? `It also checks whether Spotify plays the ${plural(unchecked, 'other linked track')} (not checked yet) and looks for another version of any it won’t.`
          : `Checks whether Spotify plays the ${plural(unchecked, 'linked track')} ${where} (not checked yet) and looks for another version of any it won’t.`,
      );
    }
    lines.push(`About ${mins} min, in the background. You review the matches, clear and unsure, before anything is saved.${other}`);
    const ok = await ask({ title: `Auto-link ${label}?`, message: lines.join(' '), confirm: `Search ${label}` });
    if (!ok) return;
  }
  try {
    const scope = target.playlistId ? { playlistId: target.playlistId } : target.trackIds ? { trackIds: [...new Set(target.trackIds)] } : { all: true };
    await jobs.start(source, { ...scope, fresh });
  } catch (err) {
    report(err);
  }
}

/** Whether a job was for the same tracks as `target`. */
function sameTarget(job, target) {
  if (target.playlistId) return job.playlistId === target.playlistId;
  if (target.trackIds) return false;
  return !job.playlistId && job.label === 'your library';
}

/** Looks for a version of `track` that Spotify will play (its link won't, or it has none). */
export const findSpotifyVersion = (track) => autoLinkSource('spotify', { trackIds: [track.id] }, { confirm: false });

/** The menu behind a struck-through Spotify icon. */
export function openSpotifyFix(anchor, track) {
  const href = sourceHref('spotify', track.spotify);
  openMenu(anchor, [
    { heading: `Spotify: ${spotifyReason(track)}` },
    { label: 'Find another version on Spotify', icon: 'sparkles', run: () => findSpotifyVersion(track) },
    { label: 'Paste a Spotify link…', icon: 'edit', run: () => editTrack(track) },
    ...(href ? [{ label: 'Open on Spotify', icon: 'external', run: () => window.open(href, '_blank', 'noopener') }] : []),
  ]);
}

/** A YouTube video that won't play here: find another, paste one, check again, or watch it on YouTube. */
export function openYouTubeFix(anchor, track) {
  const href = sourceHref('youtube', track.youtube);
  openMenu(anchor, [
    { heading: `YouTube: ${youtubeReason(track)}` },
    { label: 'Find a playable video…', icon: 'sparkles', run: () => findOnYouTube(track) },
    { label: 'Paste a YouTube link…', icon: 'edit', run: () => editTrack(track) },
    {
      label: 'Check again',
      icon: 'reset',
      run: async () => {
        try {
          const { status } = await api('/tracks/youtube-check', { method: 'POST', body: { id: track.id } });
          if (!status) return toast('YouTube didn’t answer: try again in a moment', 'error');
          store.patchTracks({ [track.id]: { youtube_status: status } });
          toast(status === 'ok' ? 'YouTube plays it here now' : `Still won’t play here: ${youtubeReason({ youtube_status: status })}`, status === 'ok' ? 'info' : 'error');
        } catch (err) {
          toast(err.message, 'error');
        }
      },
    },
    ...(href ? [{ label: 'Watch it on YouTube', icon: 'external', run: () => window.open(href, '_blank', 'noopener') }] : []),
  ]);
}

/** Asks SoundCloud again whether a track's link plays here (its owner may have changed that). */
async function checkSoundCloudAgain(track) {
  try {
    const { status } = await api('/tracks/soundcloud-check', { method: 'POST', body: { id: track.id } });
    if (!status) return toast('SoundCloud didn’t answer: try again in a moment', 'error');
    store.patchTracks({ [track.id]: { soundcloud_status: status } });
    const ok = status === 'ok';
    toast(ok ? 'SoundCloud plays it here now' : `Still won’t play here: ${soundcloudReason({ soundcloud_status: status })}`, ok ? 'info' : 'error');
  } catch (err) {
    toast(err.message, 'error');
  }
}

/** A SoundCloud track that won't play here: link another, check again, or open it on SoundCloud. */
export function openSoundCloudFix(anchor, track) {
  const href = sourceHref('soundcloud', track.soundcloud);
  openMenu(anchor, [
    { heading: `SoundCloud: ${soundcloudReason(track)}` },
    { label: 'Link another SoundCloud track…', icon: 'edit', run: () => findOnSoundCloud(track) },
    { label: 'Check again', icon: 'reset', run: () => checkSoundCloudAgain(track) },
    ...(href ? [{ label: 'Open it on SoundCloud', icon: 'external', run: () => window.open(href, '_blank', 'noopener') }] : []),
  ]);
}

/** Asks Bandcamp again whether a track's link plays (the artist may stream it again). */
async function checkBandcampAgain(track) {
  try {
    const { status } = await api('/tracks/bandcamp-check', { method: 'POST', body: { id: track.id } });
    if (!status) return toast('Bandcamp didn’t answer: try again in a moment', 'error');
    store.patchTracks({ [track.id]: { bandcamp_status: status } });
    const ok = status === 'ok';
    toast(ok ? 'Bandcamp plays it again' : `Still won’t play: ${bandcampReason({ bandcamp: 'x', bandcamp_status: status })}`, ok ? 'info' : 'error');
  } catch (err) {
    toast(err.message, 'error');
  }
}

/** A Bandcamp link that no longer plays: find another, paste one, check again, or open it. */
export function openBandcampFix(anchor, track) {
  const href = sourceHref('bandcamp', track.bandcamp);
  openMenu(anchor, [
    { heading: `Bandcamp: ${bandcampReason(track)}` },
    { label: 'Find another on Bandcamp…', icon: 'sparkles', run: () => findOnBandcamp(track) },
    { label: 'Paste a Bandcamp link…', icon: 'edit', run: () => editTrack(track) },
    { label: 'Check again', icon: 'reset', run: () => checkBandcampAgain(track) },
    ...(href ? [{ label: 'Open it on Bandcamp', icon: 'external', run: () => window.open(href, '_blank', 'noopener') }] : []),
  ]);
}

/**
 * Checks a playlist's links now (see linkcheck.svelte.js): the ones not checked in the last day.
 * Its header shows how it goes, so it's opened if you're elsewhere.
 */
export async function checkLinks(id) {
  const list = store.listById.get(id);
  if (!list) return;
  try {
    await linkCheck.start(id);
    if (store.currentList?.id !== id) location.hash = playlistHref(id);
  } catch (err) {
    report(err);
  }
}

export const openReview = () => (ui.review = true);

/**
 * Other versions of a track (live, acoustic, demos, alternate takes, remixes, remasters), found on
 * every source, to preview and add (VersionsDialog). `playlistId`: where "Add" puts them. `back`:
 * opened from the full-screen player, which comes back when the window closes.
 */
export const openVersions = (track, playlistId = store.currentList?.id ?? null, { back = false } = {}) => {
  if (track?.id) ui.versions = { trackId: track.id, playlistId, back };
};

/** Menu entries for auto-linking links (+ reviewing matches that are waiting). */
function linkItems(target) {
  const running = jobs.current?.status === 'running';
  const items = [
    { label: 'Auto-link Spotify…', icon: 'spotify', disabled: running, run: () => autoLinkSource('spotify', target) },
    { label: 'Auto-link YouTube…', icon: 'youtube', disabled: running, run: () => autoLinkSource('youtube', target) },
    { label: 'Auto-link Bandcamp…', icon: 'bandcamp', disabled: running, run: () => autoLinkSource('bandcamp', target) },
  ];
  if (jobs.current?.pending) {
    const label = sourceMeta(jobs.current.source).label;
    items.push({ label: `Review ${label} matches (${fmtCount(jobs.current.pending)})`, icon: 'check', run: openReview });
  }
  return items;
}

export const openAutoLink = (trackIds, title) => (ui.autoLink = { trackIds, title });

export function playTracks(tracks, context = {}) {
  const first = tracks.find(isPlayable);
  if (first) player.play(first, tracks, { index: tracks.indexOf(first), ...context });
  else toast('None of these have anything to play: add local files or links', 'error');
}

/** Adds tracks to "Next in queue" (at the end, or `next` to play right after the current one). */
export function queueTracks(tracks, { next = false } = {}) {
  const wasPlaying = Boolean(player.currentId);
  const n = player.addToQueue(tracks, { next });
  if (!n) return toast('Nothing to queue: none of these have anything to play', 'error');
  if (!wasPlaying) return toast(n > 1 ? `Playing the queue (${plural(n, 'track')})` : `Playing ${named(tracks.find(isPlayable))}`);
  const what = n === 1 ? named(tracks.find(isPlayable)) : plural(n, 'track');
  toast(next ? `${what} ${n === 1 ? 'plays' : 'play'} next` : `Added ${what} to the queue`, 'info', {
    action: { label: 'Show queue', run: () => (ui.queueOpen = true) },
  });
}

// ── Removing links ───────────────────────────────────────────────────────

/** Sources a track has (any of them can be removed). */
export const removableSources = (t) =>
  [...store.linkSources, 'spotify', 'local'].filter((s) => t[s]);

/**
 * Removes the `source` link from tracks (undoable). Removed links are remembered, so auto-link
 * never suggests them again, and quiet YouTube linking leaves a track alone once its YouTube link
 * has been removed.
 */
export async function removeLinks(tracks, source) {
  const targets = tracks.filter((t) => removableSources(t).includes(source));
  if (!targets.length) return;
  const label = source === 'local' ? 'local file' : `${sourceMeta(source).label} link`;
  try {
    const { before } = await store.setLinks(targets.map((t) => ({ id: t.id, source, value: '' })));
    if (targets.some((t) => t.id === player.currentId) && player.source === source) {
      if (player.hasNext) player.next();
      else player.close();
    }
    const what = targets.length === 1 ? named(targets[0]) : plural(targets.length, 'track');
    undoable(`Removed the ${label} from ${what}; it won’t be suggested again`, () => store.setLinks(before), { duration: 10_000 });
  } catch (err) {
    report(err);
  }
}

/** Right-click on a source icon: play from it, open it, find/change it, or remove it. */
export function openSourceMenu(e, track, source) {
  const meta = sourceMeta(source);
  const href = source === 'local' ? null : sourceHref(source, track[source]);
  const items = [];
  if (canPlayFrom(track, source)) items.push({ label: `Play from ${meta.label}`, icon: 'play', run: () => player.play(track, undefined, { source }) });
  if (href) items.push({ label: `Open on ${meta.label}`, icon: 'external', run: () => window.open(href, '_blank', 'noopener') });
  if (source === 'youtube') {
    items.push(
      youtubeBlocked(track)
        ? { label: 'Find a playable video…', icon: 'sparkles', run: () => findOnYouTube(track) }
        : { label: track.youtube ? 'Change YouTube link…' : 'Find on YouTube…', icon: 'search', run: () => findOnYouTube(track) },
    );
  }
  else if (source === 'bandcamp') {
    items.push(
      bandcampBlocked(track)
        ? { label: 'Find another on Bandcamp…', icon: 'sparkles', hint: bandcampReason(track), run: () => findOnBandcamp(track) }
        : { label: track.bandcamp ? 'Change Bandcamp link…' : 'Find on Bandcamp…', icon: 'search', run: () => findOnBandcamp(track) },
    );
    if (bandcampBlocked(track)) items.push({ label: 'Check again', icon: 'reset', run: () => checkBandcampAgain(track) });
  }
  else if (source === 'soundcloud') {
    items.push(
      soundcloudBlocked(track)
        ? { label: 'Link another SoundCloud track…', icon: 'edit', hint: soundcloudReason(track), run: () => findOnSoundCloud(track) }
        : { label: track.soundcloud ? 'Change SoundCloud link…' : 'Link to SoundCloud…', icon: 'search', run: () => findOnSoundCloud(track) },
    );
    if (soundcloudBlocked(track)) items.push({ label: 'Check again', icon: 'reset', run: () => checkSoundCloudAgain(track) });
  } else if (source === 'local') items.push({ label: track.local ? 'Change local file…' : 'Choose local file…', icon: 'folder', run: () => chooseLocalFile(track) });
  else if (source === 'spotify') {
    items.push(
      spotifyBlocked(track)
        ? { label: 'Find a playable version…', icon: 'sparkles', run: () => findSpotifyVersion(track) }
        : { label: track.spotify ? 'Find another version…' : 'Find on Spotify…', icon: 'search', run: () => findOnSpotify(track) },
    );
  }
  if (source !== 'local' && source !== 'soundcloud') items.push({ label: 'Paste a link…', icon: 'edit', run: () => editTrack(track) });
  if (removableSources(track).includes(source)) {
    items.push('-', { label: source === 'local' ? 'Unlink local file' : `Remove ${meta.label} link`, icon: 'unlink', danger: true, run: () => removeLinks([track], source) });
  }
  if (items.length) show(e, items);
}

/** "Remove link ▸" for one or more tracks: each source they have, with how many have it. */
function removeLinkItems(tracks) {
  const items = [...store.linkSources, 'spotify', 'local']
    .map((s) => ({ s, n: tracks.filter((t) => removableSources(t).includes(s)).length }))
    .filter((x) => x.n)
    .map(({ s, n }) => ({
      label: s === 'local' ? 'Local file' : `${sourceMeta(s).label} link`,
      icon: sourceMeta(s).icon,
      hint: tracks.length > 1 ? `${fmtCount(n)} of ${fmtCount(tracks.length)}` : undefined,
      run: () => removeLinks(tracks, s),
    }));
  return items.length ? [{ label: 'Remove link', icon: 'unlink', items }] : [];
}

/** "Add to playlist" and "Move to playlist" submenus: folders as submenus, plus search. */
export function playlistTargets(onPick, { checked = new Set(), exclude = null } = {}) {
  const build = (nodes) =>
    nodes.map((n) =>
      n.kind === 'folder'
        ? { label: n.name, icon: 'folder', items: () => (n.children.length ? build(n.children) : [{ heading: 'Empty folder' }]) }
        : { label: n.name, cover: n.id, checked: checked.has(n.id), disabled: n.id === exclude, run: () => onPick(n.id) },
    );
  return [{ label: 'New playlist…', icon: 'plus', run: () => onPick(null) }, '-', ...build(store.tree)];
}

export function playlistMenuItems(id) {
  const list = store.listById.get(id);
  if (!list) return [];
  const tracks = list.ids.map((t) => store.byId.get(t)).filter(Boolean);
  const running = jobs.current?.status === 'running';
  return [
    { label: 'Play', icon: 'play', disabled: !tracks.some(isPlayable), run: () => playTracks(tracks, { label: list.name, playlistId: id }) },
    { label: 'Add to queue', icon: 'queue', disabled: !tracks.some(isPlayable), run: () => queueTracks(tracks) },
    { label: 'Add track', icon: 'plus', items: addMenuItems(id) },
    { label: 'Reorder tracks', icon: 'grip', disabled: list.ids.length < 2, run: () => startReorder(id) },
    '-',
    { label: 'Auto-link local files…', icon: 'sparkles', run: () => openAutoLink([...new Set(list.ids)], list.name) },
    ...linkItems({ playlistId: id }),
    {
      label: 'Check links',
      icon: 'pulse',
      hint: linkCheck.progress?.status === 'running' ? 'checking…' : undefined,
      disabled: !tracks.length || linkCheck.progress?.status === 'running',
      run: () => checkLinks(id),
    },
    '-',
    { label: 'Rename…', icon: 'edit', kbd: 'F2', run: () => startRename('playlist', id) },
    { label: list.description ? 'Edit description…' : 'Add a description…', icon: 'file', run: () => editDescription(id) },
    { label: 'Duplicate', icon: 'copy', run: () => duplicatePlaylist(id) },
    { label: 'Move to folder', icon: 'folder', items: () => folderTargets([{ kind: 'playlist', id }]) },
    { label: 'Export for TuneMyMusic', icon: 'download', disabled: !tracks.length, run: () => exportTuneMyMusic({ playlistIds: [id] }) },
    { label: 'Share…', icon: 'share', hint: store.info.sharing?.pages?.[id] ? 'shared' : undefined, run: () => openShare(id) },
    ...syncMenuItems(id),
    '-',
    { label: 'Delete playlist', icon: 'trash', danger: true, run: () => deletePlaylists([id]) },
  ];
}

export const openPlaylistMenu = (where, id, opts) => show(where, playlistMenuItems(id), opts);

/** Spotify Sync's items for a playlist's menu (when it's on): sync now or stop; or sync it. */
function syncMenuItems(id) {
  const sync = store.info.spotifySync;
  if (!sync?.on) return [];
  const name = store.listById.get(id)?.name ?? 'this playlist';
  if (sync.playlists?.[id]) {
    return [
      { label: 'Sync with Spotify now', icon: 'sync', run: () => syncPlaylistNow(id) },
      {
        label: 'Stop syncing with Spotify…',
        icon: 'sync',
        run: async () => {
          const ok = await ask({
            title: `Stop syncing “${name}”?`,
            message: 'It stays here and on Spotify as it is; changes on one side don’t reach the other any more.',
            confirm: 'Stop syncing',
          });
          if (!ok) return;
          try {
            await api('/sync/drop', { method: 'POST', body: { playlistId: id } });
            await store.refresh();
            toast(`“${name}” isn’t synced any more`);
          } catch (err) {
            report(err);
          }
        },
      },
    ];
  }
  return [
    {
      label: 'Sync with Spotify…',
      icon: 'sync',
      run: async () => {
        const ok = await ask({
          title: `Sync “${name}” with Spotify?`,
          message: `Playlister makes it on Spotify (${sync.privacy === 'public' ? 'public' : 'private'}), with its tracks that Spotify has, and keeps both the same from then on. If you have one of that name there already (or it was synced before), it’s joined to that one: each gets the other’s tracks, nothing is removed.`,
          confirm: 'Sync it',
        });
        if (!ok) return;
        try {
          const { joined } = await api('/sync/push', { method: 'POST', body: { playlistId: id } });
          await store.refresh();
          toast(joined ? `“${name}” is synced with the “${joined}” you had on Spotify` : `“${name}” is on Spotify, and synced`);
        } catch (err) {
          report(err);
        }
      },
    },
  ];
}

/** Syncs a playlist with Spotify now (reading Spotify's side even if its list says nothing changed). */
export async function syncPlaylistNow(id) {
  try {
    const v = await api('/sync/now', { method: 'POST', body: { playlistId: id } });
    await store.refresh();
    toast(v.paused ? `Spotify Sync is paused: ${v.paused.message}` : 'Synced with Spotify');
  } catch (err) {
    report(err);
  }
}

/** Shares a playlist as a web page anyone can open (ShareDialog; server/sharing.js). */
export function openShare(playlistId) {
  if (store.listById.has(playlistId)) ui.share = { playlistId };
}

export function openLibraryMenu(where) {
  show(where, [
    { label: 'Add track', icon: 'plus', items: addMenuItems(null) },
    { label: 'Auto-link local files…', icon: 'sparkles', run: () => openAutoLink(null, 'your library') },
    ...linkItems({ all: true }),
    '-',
    { label: 'New playlist…', icon: 'list-plus', run: () => promptNewPlaylist() },
    { label: 'New folder…', icon: 'folder-plus', run: () => promptNewFolder() },
    '-',
    { label: 'Import a newer Spotify export…', icon: 'spotify', run: importSpotifyExport },
    { label: 'Add your Spotify listening history…', icon: 'chart', run: openSpotifyHistory },
    { label: 'Export all playlists for TuneMyMusic', icon: 'download', disabled: !store.lists.length, run: () => exportTuneMyMusic({ all: true }) },
  ]);
}

// ── Folders and the sidebar ──────────────────────────────────────────────

export async function moveItems(items, parentId, index) {
  try {
    await store.moveItems(items, parentId, index);
  } catch (err) {
    report(err);
  }
}

export async function promptNewFolder({ parentId = '', items = null } = {}) {
  const name = await ask({ title: 'New folder', value: '', placeholder: 'Folder name', confirm: 'Create' });
  if (!name) return null;
  try {
    const { id } = await store.createFolder({ name, parentId });
    if (items?.length) await store.moveItems(items, id);
    return id;
  } catch (err) {
    report(err);
    return null;
  }
}

/** "Move to folder" submenu for sidebar items (folders can't go into themselves). */
function folderTargets(items) {
  const blocked = new Set(items.filter((i) => i.kind === 'folder').map((i) => i.id));
  const build = (nodes) =>
    nodes
      .filter((n) => n.kind === 'folder' && !blocked.has(n.id))
      .flatMap((n) => {
        const sub = build(n.children);
        const here = { label: n.name, icon: 'folder', run: () => moveItems(items, n.id) };
        return sub.length ? [{ label: n.name, icon: 'folder', items: () => [{ ...here, label: `Into “${n.name}”`, icon: 'folder-open' }, '-', ...sub] }] : [here];
      });
  return [
    { label: 'Top level', icon: 'library', run: () => moveItems(items, '') },
    ...build(store.tree),
    '-',
    { label: 'New folder…', icon: 'folder-plus', run: () => promptNewFolder({ items }) },
  ];
}

async function renameFolder(id) {
  const current = store.folderById.get(id)?.name ?? '';
  const name = await ask({ title: 'Rename folder', value: current, placeholder: 'Folder name', confirm: 'Rename' });
  if (!name || name === current) return;
  try {
    await store.renameFolder(id, name);
  } catch (err) {
    report(err);
  }
}

async function deleteFolder(id) {
  const f = store.folderById.get(id);
  const ok = await ask({
    title: `Delete folder “${f?.name}”?`,
    message: 'The playlists and folders inside it move up a level; nothing else is deleted.',
    confirm: 'Delete folder',
    danger: true,
  });
  if (!ok) return;
  try {
    await store.deleteFolder(id);
  } catch (err) {
    report(err);
  }
}

async function sortFolder(parentId) {
  try {
    await store.sortFolder(parentId);
  } catch (err) {
    report(err);
  }
}

export function openFolderMenu(where, id, opts) {
  show(
    where,
    [
    { label: 'New playlist here…', icon: 'list-plus', run: () => promptNewPlaylist({ folderId: id }) },
    { label: 'New folder here…', icon: 'folder-plus', run: () => promptNewFolder({ parentId: id }) },
    '-',
    { label: 'Rename…', icon: 'edit', kbd: 'F2', run: () => startRename('folder', id) },
    { label: 'Sort A–Z', icon: 'sort', run: () => sortFolder(id) },
    { label: 'Move to folder', icon: 'folder', items: () => folderTargets([{ kind: 'folder', id }]) },
    { label: 'Export for TuneMyMusic', icon: 'download', run: () => exportTuneMyMusic({ folderIds: [id] }) },
    '-',
    { label: 'Delete folder', icon: 'trash', danger: true, run: () => deleteFolder(id) },
    ],
    opts,
  );
}

export function openSidebarMenu(where) {
  show(where, [
    { label: 'New playlist…', icon: 'list-plus', run: () => promptNewPlaylist() },
    { label: 'New folder…', icon: 'folder-plus', run: () => promptNewFolder() },
    '-',
    { label: 'Sort A–Z', icon: 'sort', run: () => sortFolder('') },
    '-',
    { label: 'Export all playlists for TuneMyMusic', icon: 'download', disabled: !store.lists.length, run: () => exportTuneMyMusic({ all: true }) },
  ]);
}

/** Right-click on several selected sidebar items. */
export function openSidebarSelectionMenu(where, items) {
  const playlists = items.filter((i) => i.kind === 'playlist').map((i) => i.id);
  show(where, [
    { heading: `${fmtCount(items.length)} selected` },
    { label: 'Move to folder', icon: 'folder', items: () => folderTargets(items) },
    { label: 'New folder with these…', icon: 'folder-plus', run: () => promptNewFolder({ items }) },
    {
      label: 'Export for TuneMyMusic',
      icon: 'download',
      run: () => exportTuneMyMusic({ playlistIds: playlists, folderIds: items.filter((i) => i.kind === 'folder').map((i) => i.id) }),
    },
    '-',
    {
      label: `Delete ${plural(playlists.length, 'playlist')}`,
      icon: 'trash',
      danger: true,
      disabled: !playlists.length,
      run: () => deletePlaylists(playlists),
    },
  ]);
}

// ── Track menus ──────────────────────────────────────────────────────────

/** The menu for one or more rows ({ t, pos }) of the current view. */
/** A track's menu (`rows`: it, or the selected ones). `reorder`: offer *Reorder tracks* (the track list's own menus). */
export function trackMenuItems(rows, { reorder = false } = {}) {
  const here = store.currentList?.id ?? null;
  const tracks = rows.map((r) => r.t);
  const ids = [...new Set(tracks.map((t) => t.id))];
  const positions = rows.map((r) => r.pos - 1);
  const pick = (target) => (target ? addTracks(target, ids) : promptNewPlaylist({ trackIds: ids }));
  const items = [];

  if (rows.length === 1) {
    const t = tracks[0];
    if (isPlayable(t)) {
      const active = player.currentId === t.id && !player.paused;
      items.push({ label: active ? 'Pause' : 'Play', icon: active ? 'pause' : 'play', run: () => player.toggle(t) });
      const sources = playableSources(t);
      if (sources.length > 1 || spotifyBlocked(t) || youtubeBlocked(t) || bandcampBlocked(t) || soundcloudBlocked(t)) {
        items.push({
          label: 'Play from',
          icon: 'wave',
          items: [
            ...(spotifyBlocked(t) ? [{ label: 'Spotify', icon: 'spotify', hint: `Not playable: ${spotifyReason(t)}`, disabled: true }] : []),
            ...(youtubeBlocked(t) ? [{ label: 'YouTube', icon: 'youtube', hint: `Not playable: ${youtubeReason(t)}`, disabled: true }] : []),
            ...(bandcampBlocked(t) ? [{ label: 'Bandcamp', icon: 'bandcamp', hint: `Not playable: ${bandcampReason(t)}`, disabled: true }] : []),
            ...(soundcloudBlocked(t) ? [{ label: 'SoundCloud', icon: 'soundcloud', hint: `Not playable: ${soundcloudReason(t)}`, disabled: true }] : []),
            ...sources.map((src) => ({
              label: sourceMeta(src).label,
              icon: sourceMeta(src).icon,
              hint: src === 'spotify' && spotifyPlayback.previews ? 'Only a preview here' : undefined,
              checked: player.currentId === t.id && player.source === src,
              run: () => player.play(t, undefined, { source: src }),
            })),
          ],
        });
      }
    }
  } else {
    items.push({ heading: `${fmtCount(rows.length)} selected` });
    if (tracks.some(isPlayable)) items.push({ label: `Play ${plural(rows.length, 'track')}`, icon: 'play', run: () => playTracks(tracks) });
  }
  if (tracks.some(isPlayable)) {
    items.push(
      { label: 'Add to queue', icon: 'queue', run: () => queueTracks(tracks) },
      { label: 'Play next', icon: 'play-next', run: () => queueTracks(tracks, { next: true }) },
    );
  }

  const inAll = here ? null : new Set(tracks.length === 1 ? tracks[0].playlists : []);
  items.push({
    label: 'Add to playlist',
    icon: 'list-plus',
    search: true,
    items: () => playlistTargets(pick, { checked: inAll ?? new Set(), exclude: here }),
  });
  if (here) {
    const move = (target) =>
      target ? moveToPlaylist(here, positions, target) : promptNewPlaylist({ move: { from: here, positions } });
    items.push({ label: 'Move to playlist', icon: 'list-move', search: true, items: () => playlistTargets(move, { exclude: here }) });
    items.push({ label: 'Remove from this playlist', icon: 'x', kbd: 'Del', run: () => removeAt(here, positions) });
    if (store.canReorder) items.push(...moveEndItems(here, positions));
    if (reorder) items.push({ label: 'Reorder tracks', icon: 'grip', run: () => startReorder(here) });
  }
  items.push('-');

  if (rows.length === 1) {
    const t = tracks[0];
    // The artist's and album's pages (on a phone, where a row's names aren't links, the way there).
    const artist = store.artists.first(t.artist);
    if (artist) items.push({ label: `More by ${artist}`, icon: 'artist', run: () => (location.hash = artistHref(artist)) });
    if (t.album) items.push({ label: 'Go to album', hint: t.album, icon: 'disc', run: () => (location.hash = store.albumHrefOf(t)) });
    if (t.title) items.push({ label: 'Other versions…', hint: 'live, acoustic, remixes…', icon: 'versions', run: () => openVersions(t, here) });
    if (artist || t.album || t.title) items.push('-');
    items.push({ label: t.local ? 'Change local file…' : 'Choose local file…', icon: 'folder', run: () => chooseLocalFile(t) });
    items.push({ label: t.locked ? 'Links & local file…' : 'Edit details…', icon: 'edit', run: () => editTrack(t) });
    items.push({ label: 'Choose cover…', icon: 'image', run: () => (ui.coverPicker = { trackId: t.id }) });
    items.push(
      youtubeBlocked(t)
        ? { label: 'Find a playable video on YouTube…', icon: 'youtube', hint: `This video: ${youtubeReason(t)}`, run: () => findOnYouTube(t) }
        : { label: t.youtube ? 'Change YouTube link…' : 'Find on YouTube…', icon: 'youtube', run: () => findOnYouTube(t) },
    );
    items.push(
      bandcampBlocked(t)
        ? { label: 'Find another on Bandcamp…', icon: 'bandcamp', hint: `This one: ${bandcampReason(t)}`, run: () => findOnBandcamp(t) }
        : { label: t.bandcamp ? 'Change Bandcamp link…' : 'Find on Bandcamp…', icon: 'bandcamp', run: () => findOnBandcamp(t) },
    );
    items.push(
      soundcloudBlocked(t)
        ? { label: 'Link another SoundCloud track…', icon: 'soundcloud', hint: `This one: ${soundcloudReason(t)}`, run: () => findOnSoundCloud(t) }
        : { label: t.soundcloud ? 'Change SoundCloud link…' : 'Link to SoundCloud…', icon: 'soundcloud', run: () => findOnSoundCloud(t) },
    );
    if (spotifyBlocked(t) || !t.spotify) {
      items.push({
        label: spotifyBlocked(t) ? 'Find a playable version on Spotify…' : 'Find on Spotify…',
        icon: 'spotify',
        hint: spotifyBlocked(t) ? `This link: ${spotifyReason(t)}` : undefined,
        run: () => (spotifyBlocked(t) ? findSpotifyVersion(t) : findOnSpotify(t)),
      });
    }
    const open = store.sources
      .filter((s) => s !== 'local')
      .map((s) => ({ s, href: sourceHref(s, t[s]) }))
      .filter((x) => x.href)
      .map(({ s, href }) => ({ label: `Open on ${sourceMeta(s).label}`, icon: sourceMeta(s).icon, run: () => window.open(href, '_blank', 'noopener') }));
    items.push(...open);
    if (t.playlists.length) {
      items.push({
        label: `In ${plural(t.playlists.length, 'playlist')}`,
        icon: 'library',
        items: () =>
          t.playlists.map((id) => ({
            label: store.playlistName(id),
            cover: id,
            checked: id === here,
            run: () => (location.hash = playlistHref(id)),
            remove: { label: `Remove from ${store.playlistName(id)}`, run: () => removeFromPlaylist(id, t.id) },
          })),
      });
    }
  } else {
    items.push(
      { label: 'Auto-link local files…', icon: 'sparkles', run: () => openAutoLink(ids, `${plural(ids.length, 'selected track')}`) },
      ...linkItems({ trackIds: ids }),
    );
  }
  items.push(...removeLinkItems([...new Map(tracks.map((t) => [t.id, t])).values()]));
  items.push('-', {
    label: rows.length === 1 ? 'Delete from library' : `Delete ${plural(ids.length, 'track')} from library`,
    icon: 'trash',
    danger: true,
    run: () => confirmDeleteTracks(ids.map((id) => store.byId.get(id)).filter(Boolean)),
  });
  return items;
}

export const openTrackMenu = (where, rows, opts) => show(where, trackMenuItems(rows, opts));

/** Just the "Add to playlist" list (with search), e.g. from the selection bar. */
export function openAddToPlaylistMenu(anchor, rows) {
  const ids = [...new Set(rows.map((r) => r.t.id))];
  const here = store.currentList?.id ?? null;
  openMenu(anchor, playlistTargets((target) => (target ? addTracks(target, ids) : promptNewPlaylist({ trackIds: ids })), { exclude: here }), {
    search: true,
  });
}

// ── Sharing ──────────────────────────────────────────────────────────────

/** A track's public links (every source but its local file), the one it's playing from first: [{ source, label, icon, href }] */
export function trackLinks(t, playing = null) {
  if (!t) return [];
  const links = store.sources
    .filter((s) => s !== 'local')
    .map((s) => ({ source: s, href: sourceHref(s, t[s]) }))
    .filter((x) => x.href)
    .map((x) => ({ ...x, label: sourceMeta(x.source).label, icon: sourceMeta(x.source).icon }));
  return links.sort((a, b) => (b.source === playing) - (a.source === playing));
}

/** Copies text, or shows it to copy by hand when the browser won't let the page do it. */
async function copyOrShow(text, done, what = 'link') {
  if (await copyText(text)) return toast(done);
  await ask({
    title: `Copy the ${what}`,
    message: 'Your browser didn’t let Playlister copy it. Select it and copy it yourself:',
    value: text,
    confirm: 'Done',
  });
}

/**
 * Share the track playing: copies its link (Spotify, YouTube, Bandcamp…; never the local file).
 * With several, a menu at `anchor` lets you pick one, or copy them all.
 */
export function shareTrack(anchor, t, playing = null) {
  const links = trackLinks(t, playing);
  const name = t?.title ? `“${t.title}”` : 'this track';
  if (!links.length) return toast('Nothing to share: this track only has a local file', 'error');
  const copy = (l) => copyOrShow(l.href, `Copied the ${l.label} link to ${name}`);
  if (links.length === 1) return copy(links[0]);
  const all = [[t.title, t.artist].filter(Boolean).join(' · '), ...links.map((l) => `${l.label}: ${l.href}`)].filter(Boolean).join('\n');
  openMenu(anchor, [
    { heading: 'Copy a link to share' },
    ...links.map((l) => ({ label: `${l.label} link`, icon: l.icon, hint: l.source === playing ? 'playing from here' : undefined, run: () => copy(l) })),
    '-',
    { label: `All ${links.length} links`, icon: 'copy', run: () => copyOrShow(all, `Copied ${links.length} links to ${name}`, 'links') },
  ]);
}

// ── Setup, backups ───────────────────────────────────────────────────────

/** Imports a newer Spotify export into the library, adding only (see ImportDialog). */
export async function importSpotifyExport() {
  const picked = await chooseSpotifyExport();
  if (!picked) return;
  try {
    const preview = await api('/import/preview', { method: 'POST', body: { file: picked.file } });
    const nothing = !preview.newPlaylists.length && !preview.updates.length && !preview.removedBefore.length && !preview.deletedPlaylists.length;
    if (nothing) {
      return toast(
        preview.synced
          ? 'Nothing new outside your synced playlists (Spotify Sync keeps those up to date)'
          : 'Nothing new: everything in this export is already in Playlister',
      );
    }
    ui.importer = { file: picked.file, fileName: picked.file.split(/[\\/]/).pop(), preview };
  } catch (err) {
    report(err);
  }
}

/** Opens the inbox window: tracks from your Spotify playlist named "Playlister" (InboxDialog). */
export function openInbox() {
  ui.inbox = true;
}

/** Opens the window for adding your Spotify listening history to Stats (SpotifyHistoryDialog). */
export function openSpotifyHistory() {
  ui.history = true;
}

/** Picks the Spotify export (my_spotify_data.zip, or a Playlist1.json) and returns { file, summary } (or null). */
export async function chooseSpotifyExport() {
  const file = await pickPath({
    mode: 'file',
    scope: 'fs',
    show: 'export',
    title: 'Choose your Spotify export',
    subtitle: 'my_spotify_data.zip as it is, or Playlist1.json from its “Spotify Account Data” folder.',
    // (In a container: your Downloads, or the folder DOCKER_FILES_DIR mounts, as on your computer.)
    start: store.info.filesPath || store.info.dataPath || null,
    upload: { to: '/uploads/export', accept: '.zip,.json' },
  });
  if (!file) return null;
  try {
    return { file, summary: await api(`/spotify/inspect?path=${encodeURIComponent(file)}`) };
  } catch (err) {
    report(err);
    return null;
  }
}

/**
 * Downloads playlists as a CSV for TuneMyMusic (tunemymusic.com → "Upload file"), which can then
 * move them to Spotify, Apple Music, YouTube Music, Tidal, Deezer and others.
 * target: { playlistIds } | { folderIds } | { playlistIds, folderIds } | { all: true }
 */
export async function exportTuneMyMusic(target) {
  try {
    const name = await download('/export/tunemymusic', target);
    toast(`Saved ${name}. On TuneMyMusic, choose “Upload file” as the source and pick it.`, 'info', {
      action: { label: 'Open TuneMyMusic', run: () => window.open('https://www.tunemymusic.com/', '_blank', 'noopener') },
      duration: 12_000,
    });
  } catch (err) {
    report(err);
  }
}

/**
 * This browser's own preferences (sidebar width, open folders, volume…), kept in backups too. Not
 * the plays it's still to send to the server (Stats counts them where they were played).
 */
const isPagePref = (k) => typeof k === 'string' && k.startsWith('playlister:') && !k.startsWith('playlister:listening:') && k !== 'playlister:plays-pending';
function pagePrefs() {
  const prefs = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (isPagePref(k)) prefs[k] = localStorage.getItem(k);
    }
  } catch {}
  return prefs;
}

/** Downloads a backup of everything; `includeSecrets: false` leaves the credentials out (the Spotify key and account). */
export async function downloadBackup({ includeSecrets = true } = {}) {
  try {
    const name = await download('/backup', { prefs: pagePrefs(), includeSecrets });
    toast(`Saved ${name}`);
    return true;
  } catch (err) {
    report(err);
    return false;
  }
}

/** Restores a backup zip chosen by the user (asks first if a library exists), then reloads. */
/**
 * Restores a backup, as chosen in RestoreDialog: everything, or settings and what was fetched
 * only; and whether it was made on this computer (then the waits services asked for apply here).
 */
export async function restoreBackup(file) {
  const choice = await new Promise((resolve) => (ui.restore = { file, resolve }));
  if (!choice) return false;
  try {
    const r = await store.restore(file, choice);
    // This browser's preferences become the backup's (one set since, that the backup doesn't have,
    // goes back to its default); plays still to be sent stay (see isPagePref).
    if (r.prefs && typeof r.prefs === 'object') {
      try {
        const mine = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
        for (const k of mine) if (isPagePref(k) && !(k in r.prefs)) localStorage.removeItem(k);
        for (const [k, v] of Object.entries(r.prefs)) if (isPagePref(k) && typeof v === 'string') localStorage.setItem(k, v);
      } catch {}
    }
    let message =
      r.mode === 'settings'
        ? store.info.initialized
          ? 'Restored the settings and what Playlister had fetched: your library here is as it was'
          : 'Restored the settings and what Playlister had fetched: now set up your library'
        : `Restored ${plural(r.playlists, 'playlist')}${r.folders ? ` (in ${plural(r.folders, 'folder')})` : ''} and ${plural(r.tracks, 'track')}`;
    if (r.waits) message += ` (and ${plural(r.waits, 'wait')} a service asked for)`;
    if (r.musicDirChosen && r.musicDirFound) message += `. Its music folder (${r.musicDirChosen}) isn’t in this container: your music here (${r.musicDir}) is used`;
    else if (!r.musicDirFound) message += `. Your local music folder (${r.musicDir}) isn’t on this computer: choose it in Settings`;
    toastAfterReload(message, r.musicDirFound ? 'info' : 'error');
    location.reload(); // so the restored page preferences (sidebar, folders, volume) apply too
    return true;
  } catch (err) {
    report(err);
    return false;
  }
}
