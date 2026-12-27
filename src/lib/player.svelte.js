import { untrack } from 'svelte';
import { store } from './store.svelte.js';
import { toast } from './toast.svelte.js';
import { api } from './api.js';
import {
  bandcampBlocked,
  bandcampTrack,
  STATUS_COLUMN,
  soundcloudBlocked,
  soundcloudTrack,
  sourceMeta,
  spotifyBlocked,
  spotifyReason,
  spotifyTrackId,
  youtubeBlocked,
  youtubeId,
} from './sources.js';
import { spotifyStatusNow } from './spotifycheck.js';
import { AudioEngine, SoundCloudEngine, SpotifyEngine, YouTubeEngine } from './engines.js';
import { SpotifySdkEngine, sdkUsable, sdkWanted, spotifySdk } from './spotifysdk.svelte.js';
import { copies } from './copies.svelte.js';
import { listening } from './listening.svelte.js';
import { playlistHref } from './util.js';

/** Sources the player can use, in the usual order of preference (also the Sources column's). */
export const DEFAULT_PLAY_ORDER = ['spotify', 'youtube', 'bandcamp', 'soundcloud', 'local'];
const isOrder = (o) => Array.isArray(o) && o.length === DEFAULT_PLAY_ORDER.length && DEFAULT_PLAY_ORDER.every((s) => o.includes(s));
/** The order you chose (Settings → Playback; kept with the library, so the same everywhere), or the usual one. */
export const chosenPlayOrder = () => (isOrder(store.info?.playOrder) ? store.info.playOrder : DEFAULT_PLAY_ORDER);

// ── Spotify previews ─────────────────────────────────────────────────────
// Spotify's embedded player plays full tracks only when you're logged in to Spotify (with Premium)
// in this browser and it shares that login; otherwise it plays 30-second previews. It doesn't
// say which, but it does say how long what it plays is: half a minute or less for a track we know
// is minutes long means previews. Then the other sources come first (see playOrder) and tracks that only have
// Spotify get YouTube links (quiet.svelte.js). Remembered per browser; a track that plays in full
// turns it off again. It can also be set by hand (Settings). None of this applies while Spotify
// plays through your account (spotifysdk.svelte.js): that's full tracks.
const PREVIEWS_KEY = 'playlister:spotify-previews';
function savedPreviews() {
  try {
    const v = JSON.parse(localStorage.getItem(PREVIEWS_KEY) ?? 'null');
    return { previews: Boolean(v?.previews), at: Number(v?.at) || 0, manual: Boolean(v?.manual) };
  } catch {
    return { previews: false, at: 0, manual: false };
  }
}
/** { previews: Spotify only plays previews here, at: when that was found out (0: not yet), manual: set by hand } */
export const spotifyPlayback = $state(savedPreviews());

/** Records whether Spotify plays previews here. → whether that changed */
export function setSpotifyPreviews(previews, { manual = false } = {}) {
  const changed = spotifyPlayback.previews !== previews;
  Object.assign(spotifyPlayback, { previews, at: Date.now(), manual });
  try {
    localStorage.setItem(PREVIEWS_KEY, JSON.stringify(spotifyPlayback));
  } catch {}
  return changed;
}

// When each playlist was last played (this browser), for "Recently played" in the sidebar.
const PLAYED_KEY = 'playlister:played-lists';
function savedPlayed() {
  try {
    return JSON.parse(localStorage.getItem(PLAYED_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
/** { playlistId → when it was last played (ms) } */
export const playedLists = $state(savedPlayed());
function markPlayed(id) {
  if (!id) return;
  playedLists[id] = Date.now();
  try {
    localStorage.setItem(PLAYED_KEY, JSON.stringify(playedLists));
  } catch {}
}

// ── YouTube not starting videos (this session) ───────────────────────────
// When YouTube's player won't start videos here (its "confirm you're not a bot" check, on a VPN),
// a video that didn't start goes to the end of its track's sources for this session, and after
// two in a row YouTube goes to the end for every track, until a YouTube video plays again.
export const youtubeTrouble = $state({ stalled: 0, on: false });
const stalledVideos = new Set();

// ── SoundCloud tracks that won't play here (this session) ────────────────
// A track SoundCloud's player didn't start, or only plays a preview of (tracks for SoundCloud Go+
// listeners): the track's other sources first, for this session.
const soundcloudAside = new Set();

/**
 * The order sources are tried in: the one you chose, except that, in this browser, Spotify goes
 * last when it only plays previews here, and YouTube while it won't start videos.
 */
export function playOrder() {
  const last = (order, s) => [...order.filter((x) => x !== s), s];
  let order = chosenPlayOrder();
  if (spotifyPlayback.previews && !sdkUsable()) order = last(order, 'spotify');
  if (youtubeTrouble.on) order = last(order, 'youtube');
  return order;
}

/** What to hand the engine for `source` (null if the track can't play from it). */
function target(t, source) {
  if (!t) return null;
  if (source === 'spotify') {
    if (spotifyBlocked(t)) return null; // Spotify won't play it here
    const id = spotifyTrackId(t.spotify);
    return id ? `spotify:track:${id}` : null;
  }
  if (source === 'youtube') return youtubeBlocked(t) ? null : youtubeId(t.youtube); // (won't play here)
  if (source === 'bandcamp') return bandcampBlocked(t) ? null : bandcampTrack(t.bandcamp); // (gone, or no longer streams)
  if (source === 'soundcloud') return soundcloudBlocked(t) ? null : soundcloudTrack(t.soundcloud); // (won't play here)
  if (source === 'local') return t.local && t.local_status === 'ok' ? `/api/local/${encodeURIComponent(t.id)}` : null;
  return null;
}

export function playableSources(t) {
  let order = playOrder().filter((s) => target(t, s));
  // (A video that didn't start this session, a SoundCloud track that only plays a preview: the track's other sources first.)
  const last = (s) => (order.length > 1 ? [...order.filter((x) => x !== s), s] : order);
  if (stalledVideos.has(youtubeId(t?.youtube))) order = last('youtube');
  if (soundcloudAside.has(soundcloudTrack(t?.soundcloud))) order = last('soundcloud');
  return order;
}
/** The track only plays as a Spotify preview here (nothing else to play it from). */
export const onlyPreview = (t) => spotifyPlayback.previews && !sdkUsable() && playableSources(t).join() === 'spotify';
export const canPlayFrom = (t, source) => Boolean(target(t, source));
export const isPlayable = (t) => playableSources(t).length > 0;

const VOLUME_KEY = 'playlister:volume';
const DOCK_KEY = 'playlister:dock-shown';
const OLD_DOCK_KEY = 'playlister:dock'; // (kept every player's state, defaults included)
const HIDE_PLAYERS_KEY = 'playlister:hide-players';

// ── Where you left off ───────────────────────────────────────────────────
// What's playing (the track, its source, the list it plays from and the queue) and how far in,
// kept in this browser, so a reload (or opening Playlister again) brings the player back, paused
// there: Play carries on from that point. Two keys: the position changes every few seconds, the
// rest only when the track or the list does.
const RESUME_KEY = 'playlister:now-playing';
const RESUME_AT_KEY = 'playlister:now-playing-at';
const KEEP_BEHIND = 500; // (of a very long list, the tracks kept around the current one)
const KEEP_AHEAD = 5000;
function readKey(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
function writeKey(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

/**
 * Settings → Playback, in this browser: YouTube's and SoundCloud's players start tucked away
 * (they still play) instead of showing. On unless you turn it off; off, they show, as YouTube's
 * rules for sites that embed its player ask, and SoundCloud's player credits the creator.
 */
export const playerWindows = $state({ hideByDefault: readKey(HIDE_PLAYERS_KEY) !== false });

/** Whether each embedded player shows when nothing was chosen for it: YouTube's and SoundCloud's as Settings says (hidden, at first), Spotify's doesn't. */
const dockDefaults = () => ({ spotify: false, youtube: !playerWindows.hideByDefault, soundcloud: !playerWindows.hideByDefault });

/**
 * Whether each embedded player (bottom right) shows: the default (dockDefaults), or what you chose
 * with the player button. Only the choices you made are kept, so a player you never touched
 * follows the default.
 */
function savedDock() {
  const fallback = dockDefaults();
  try {
    let saved = JSON.parse(localStorage.getItem(DOCK_KEY) ?? 'null');
    if (!saved) {
      // From before: it kept every player's state, defaults included; what differed from the
      // defaults then (Spotify's shown, YouTube's hidden) was surely chosen.
      const old = JSON.parse(localStorage.getItem(OLD_DOCK_KEY) ?? '{}');
      saved = { ...(old?.spotify === true ? { spotify: true } : {}), ...(old?.youtube === false ? { youtube: false } : {}) };
      localStorage.setItem(DOCK_KEY, JSON.stringify(saved));
      localStorage.removeItem(OLD_DOCK_KEY);
    }
    return { ...fallback, ...saved };
  } catch {
    return fallback;
  }
}

function savedVolume() {
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    const v = Number(raw);
    return raw !== null && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8;
  } catch {
    return 0.8;
  }
}

/**
 * Plays tracks from Spotify, YouTube, Bandcamp, SoundCloud or a local file. A new track plays from the first
 * source it has in playOrder() (unless one is asked for); resuming keeps the source it was using.
 *
 * What plays next works like Spotify: tracks you queued ("Next in queue") play first, then the
 * list you started playing from carries on ("Next from …"). Previous goes back through what played.
 */
class Player {
  currentId = $state(null);
  source = $state(null); // the source the current track is playing from
  paused = $state(true);
  loading = $state(false);
  time = $state(0);
  duration = $state(0);
  loaded = $state(0); // how far in the track has loaded (seconds; 0: can't tell), for the seek bar
  volume = $state(savedVolume());
  muted = $state(false);
  dockShown = $state(savedDock()); // { spotify, youtube, soundcloud }: the embedded player window, per source
  /** The current source's player window is tucked away (it keeps playing). */
  dockHidden = $derived(!this.dockShown[this.source]);
  /**
   * The list playing started from: ids in its order (repeats allowed), the current position, its
   * name, and where it is (a playlist, an artist's or album's page, All tracks, Stats: href).
   */
  context = $state.raw({ ids: [], index: -1, label: '', playlistId: null, href: '' });
  /** Where to go back to the list playing started from ('' if nowhere: a list that's gone). */
  contextHref = $derived(
    this.context.playlistId ? (store.listById.has(this.context.playlistId) ? playlistHref(this.context.playlistId) : '') : this.context.href || '',
  );
  /** The playing playlist's tracks now, if it's a playlist (one taken out of it since isn't played). */
  #inList = $derived.by(() => {
    const list = this.context.playlistId ? store.listById.get(this.context.playlistId) : null;
    return list ? new Set(list.ids) : null;
  });
  /** Tracks queued by hand, played before the context carries on: [{ key, id }]. */
  upNext = $state.raw([]);
  from = $state('context'); // where the current track came from: 'context' | 'queue'
  /** The track is back from last time (see RESUME_KEY), paused where you left off, and not loaded yet: Play loads it there. */
  parked = $state(false);
  #history = []; // [{ id, from, context, index }]: what played before, for Previous
  #qkey = 0;
  #snapshot = $state.raw(null); // keeps the now-playing info if the track is deleted
  #engine = null;
  #engines = {};
  #hosts = null;
  #seq = 0;
  #tried = [];
  #explicit = false;
  #lengthChecked = -1; // the start (#seq) whose Spotify length was looked at
  #httpHinted = false; // told you full Spotify tracks need https:// here (once)
  #startAt = 0; // where the current start began (seconds): another source it moves on to starts there too
  #startedAt = 0; // (performance.now() of that start)
  #restored = false; // restore() has run: from then on, what plays is kept (#keep)
  #keptAt = 0;
  #failsInRow = 0; // tracks skipped in a row because nothing would play them

  current = $derived(store.byId.get(this.currentId) ?? this.#snapshot);
  /** The context's next playable tracks (up to 50): [{ index, t }]. */
  upcoming = $derived.by(() => {
    const { ids, index } = this.context;
    const out = [];
    const inList = this.#inList;
    for (let i = index + 1; i < ids.length && out.length < 50; i++) {
      const t = store.byId.get(ids[i]);
      if (t && isPlayable(t) && (!inList || inList.has(t.id))) out.push({ index: i, t });
    }
    return out;
  });
  /** How many playable tracks are left in the context after the current one. */
  upcomingCount = $derived.by(() => {
    const { ids, index } = this.context;
    const inList = this.#inList;
    let n = 0;
    for (let i = index + 1; i < ids.length; i++) if (isPlayable(store.byId.get(ids[i])) && (!inList || inList.has(ids[i]))) n++;
    return n;
  });
  hasNext = $derived(this.currentId !== null && (this.upNext.length > 0 || this.upcoming.length > 0));
  /** What Next would play: the first playable queued track, else the context's next (or null). */
  peekNext = $derived.by(() => {
    if (this.currentId === null) return null;
    for (const q of this.upNext) {
      const t = store.byId.get(q.id);
      if (t && isPlayable(t)) return t;
    }
    return this.upcoming[0]?.t ?? null;
  });
  /** Spotify plays through your account here (spotifysdk.svelte.js), not its embedded player. */
  sdk = $state(false);
  /** Spotify's embed has no volume control. */
  volumeControl = $derived(this.source !== 'spotify' || this.sdk);
  /** The source shows a player window of its own (YouTube's, SoundCloud's, Spotify's embedded one): the dock. */
  dockable = $derived(this.source === 'youtube' || this.source === 'soundcloud' || (this.source === 'spotify' && !this.sdk));

  constructor() {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      const on = (action, fn) => {
        try {
          navigator.mediaSession.setActionHandler(action, fn);
        } catch {}
      };
      on('play', () => this.paused && this.toggle());
      on('pause', () => !this.paused && this.toggle());
      on('previoustrack', () => this.prev());
      on('nexttrack', () => this.next());
      on('seekto', (d) => this.seek(d.seekTime));
    }
    // Keep what's playing (for the next visit) whenever it changes, and the position when the
    // page goes away.
    $effect.root(() => {
      $effect(() => {
        void [this.currentId, this.source, this.context, this.upNext, this.from];
        untrack(() => this.#keep());
      });
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => this.#keepPosition());
      document.addEventListener('visibilitychange', () => document.hidden && this.#keepPosition());
    }
  }

  /** Keeps what's playing (see RESUME_KEY); nothing playing forgets it. */
  #keep() {
    if (!this.#restored) return; // (not before last time's has been brought back)
    if (!this.currentId) {
      writeKey(RESUME_KEY, null);
      writeKey(RESUME_AT_KEY, null);
      return;
    }
    const { ids, index, label, playlistId, href } = this.context;
    const first = Math.max(0, index - KEEP_BEHIND);
    writeKey(RESUME_KEY, {
      id: this.currentId,
      source: this.source,
      from: this.from,
      context: { ids: ids.slice(first, Math.max(index, 0) + KEEP_AHEAD), index: index - first, label, playlistId, href },
      upNext: this.upNext.map((q) => q.id),
    });
    this.#keepPosition();
  }

  #keepPosition() {
    if (!this.#restored || !this.currentId) return;
    this.#keptAt = Date.now();
    writeKey(RESUME_AT_KEY, { id: this.currentId, time: Math.round(this.time * 10) / 10, duration: Math.round(this.duration * 10) / 10 });
  }

  /**
   * Brings back what was playing last time (in this browser), paused where it was: once, when
   * the library has loaded. A track no longer in the library (or with nothing to play it from)
   * isn't brought back.
   */
  restore() {
    if (this.#restored) return;
    this.#restored = true;
    if (this.currentId) return void this.#keep(); // (something's playing already)
    const saved = readKey(RESUME_KEY);
    const t = store.byId.get(saved?.id);
    const sources = t ? playableSources(t) : [];
    if (!sources.length) return void this.#keep(); // (forgets it)
    const known = (id) => typeof id === 'string' && store.byId.has(id);
    let ids = Array.isArray(saved.context?.ids) ? saved.context.ids.filter((id) => typeof id === 'string') : [];
    let index = Number.isInteger(saved.context?.index) ? saved.context.index : -1;
    const from = saved.from === 'queue' ? 'queue' : 'context';
    if (from === 'context' && ids[index] !== t.id) index = ids.indexOf(t.id);
    if (from === 'context' && index < 0) [ids, index] = [[t.id], 0];
    index = Math.min(Math.max(index, -1), ids.length - 1);
    const playlistId = typeof saved.context?.playlistId === 'string' && store.listById.has(saved.context.playlistId) ? saved.context.playlistId : null;
    const href = typeof saved.context?.href === 'string' && /^#\/(all|stats)\b/.test(saved.context.href) ? saved.context.href : '';
    this.context = { ids, index, label: playlistId ? store.listById.get(playlistId).name : String(saved.context?.label ?? ''), playlistId, href };
    this.from = from;
    this.upNext = (Array.isArray(saved.upNext) ? saved.upNext : []).filter(known).map((id) => ({ key: ++this.#qkey, id }));
    const at = readKey(RESUME_AT_KEY);
    const duration = (at?.id === t.id && Number(at.duration)) || Number(t.duration) || 0;
    let time = at?.id === t.id ? Math.max(0, Number(at.time) || 0) : 0;
    if (duration && time > duration - 5) time = 0; // (it had finished: from the start)
    this.currentId = t.id;
    this.source = sources.includes(saved.source) ? saved.source : sources[0];
    this.#snapshot = { id: t.id, title: t.title, artist: t.artist, album: t.album, playlists: [...(t.playlists ?? [])] };
    this.time = time;
    this.duration = duration;
    this.paused = true;
    this.loading = false;
    this.parked = true;
    if ('mediaSession' in navigator && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album });
    }
  }

  /** Play on a track brought back from last time: loads it, from where you left off. */
  #unpark() {
    const t = store.byId.get(this.currentId);
    const sources = t ? playableSources(t) : [];
    if (!sources.length) {
      toast(`Nothing to play for “${this.current?.title || 'this track'}” any more`, 'error');
      return this.close();
    }
    this.#start(t, sources.includes(this.source) ? this.source : sources[0], { explicit: false, tried: [], at: this.time });
  }

  /** Where the YouTube, SoundCloud and Spotify players live (the dock). */
  attachHosts(hosts) {
    this.#hosts = hosts;
  }

  #engineFor(source) {
    const kind =
      source === 'youtube' || source === 'soundcloud' ? source : source === 'spotify' ? (sdkUsable() ? 'spotify-sdk' : 'spotify') : 'audio';
    if (this.#engines[kind]) return this.#engines[kind];
    const self = this;
    let engine;
    const on = {
      state(paused) {
        if (self.#engine !== engine) return;
        if (paused && !self.paused) self.#keepPosition();
        self.paused = paused;
        if (!paused) {
          self.loading = false;
          self.#failsInRow = 0;
          self.#linkPlayed();
        }
        if (!paused && kind === 'youtube') self.#youtubeStarted();
      },
      time(t, d) {
        if (self.#engine !== engine) return;
        // (Starting partway in: the engine may say 0 for a few moments before it gets there.)
        if (t < self.#startAt - 1 && performance.now() - self.#startedAt < 8000) return;
        self.time = t;
        self.loaded = engine.loaded?.() ?? 0;
        listening.tick(t, !self.paused);
        if (d) self.duration = d;
        if (Date.now() - self.#keptAt > 5000) self.#keepPosition();
        if (d && kind === 'spotify') self.#spotifyLength(d);
        if (kind === 'soundcloud' && t > self.#startAt + 0.5) self.#soundcloudStarted();
      },
      ended() {
        if (self.#engine === engine) self.#ended();
      },
      error(message, info) {
        if (self.#engine !== engine) return;
        if (info?.sdkFatal) return self.#sdkFallback(message);
        if (info?.youtube === 'stalled') self.#youtubeStalled();
        if (info?.soundcloud) self.#soundcloudFailed();
        self.#failed(message, { stalled: info?.youtube === 'stalled' || info?.soundcloud === 'stalled' });
      },
      /** (SoundCloud's player:) what it loaded: { seconds: its full length, preview: only a preview plays here }. */
      sound(info) {
        if (self.#engine === engine) self.#soundcloudSound(info);
      },
    };
    if (kind === 'youtube') engine = new YouTubeEngine(on, this.#hosts.youtube);
    else if (kind === 'soundcloud') engine = new SoundCloudEngine(on, this.#hosts.soundcloud);
    else if (kind === 'spotify') engine = new SpotifyEngine(on, this.#hosts.spotify);
    else if (kind === 'spotify-sdk') engine = new SpotifySdkEngine(on);
    else engine = new AudioEngine(on);
    return (this.#engines[kind] = engine);
  }

  /**
   * Starts `track` (from `source`, or its first playable one); `list` becomes what plays after it
   * (`index` is its position there, for lists with repeats). Queued tracks stay queued.
   */
  play(
    track,
    list = store.visible.map((r) => r.t),
    { source = null, index = null, label = store.viewTitle, playlistId = store.currentList?.id ?? null, href = store.viewHref } = {},
  ) {
    const sources = playableSources(track);
    const src = source && sources.includes(source) ? source : sources[0];
    if (!src) {
      toast(`Nothing to play for “${track?.title || 'this track'}”: add a local file or a link`, 'error');
      return;
    }
    let ids = list.map((t) => t.id);
    let at = index ?? ids.indexOf(track.id);
    if (ids[at] !== track.id) [ids, at] = [[track.id], 0];
    this.#remember();
    this.context = { ids, index: at, label, playlistId, href: playlistId ? '' : href };
    this.from = 'context';
    this.#start(track, src, { explicit: Boolean(source), tried: [] });
  }

  // ── The queue ──────────────────────────────────────────────────────────
  /** Queues playable tracks (at the end, or `next` to play right after this one). → how many. */
  addToQueue(tracks, { next = false } = {}) {
    const items = tracks.filter(isPlayable).map((t) => ({ key: ++this.#qkey, id: t.id }));
    if (!items.length) return 0;
    this.upNext = next ? [...items, ...this.upNext] : [...this.upNext, ...items];
    if (!this.currentId) this.next(); // nothing playing: start with the queue
    return items.length;
  }

  removeFromQueue(key) {
    this.upNext = this.upNext.filter((q) => q.key !== key);
  }

  clearQueue() {
    this.upNext = [];
  }

  /** Moves a queued track to position `to` (in the queue as it is before the move). */
  moveInQueue(key, to) {
    const from = this.upNext.findIndex((q) => q.key === key);
    if (from < 0) return;
    const list = [...this.upNext];
    const [item] = list.splice(from, 1);
    list.splice(to > from ? to - 1 : to, 0, item);
    this.upNext = list;
  }

  /** Plays a queued track now, skipping the ones queued before it. */
  playQueued(key) {
    const i = this.upNext.findIndex((q) => q.key === key);
    if (i < 0) return;
    this.upNext = this.upNext.slice(i);
    this.next();
  }

  /** Jumps to a later track of the context (the queue stays). */
  playContextAt(index) {
    const t = store.byId.get(this.context.ids[index]);
    if (!t || !isPlayable(t)) return;
    this.#remember();
    this.context = { ...this.context, index };
    this.from = 'context';
    this.#start(t, playableSources(t)[0], { explicit: false, tried: [] });
  }

  #remember() {
    if (!this.currentId) return;
    this.#history.push({ id: this.currentId, from: this.from, context: this.context, index: this.context.index });
    if (this.#history.length > 200) this.#history.shift();
  }

  /**
   * Play/pause. The current track resumes from the source it was using; a different track (or an
   * explicitly different source) starts fresh.
   */
  toggle(track, source = null) {
    // (Another source for the track playing: it starts again from there, in the same list.)
    if (track && track.id === this.currentId && source && source !== this.source) return this.#start(track, source, { explicit: true, tried: [] });
    if (track && track.id !== this.currentId) return this.play(track, undefined, { source });
    if (this.parked) return this.#unpark();
    if (!this.currentId || !this.#engine) return;
    if (this.paused) this.#engine.play();
    else this.#engine.pause();
  }

  /** The next track: the first queued one, else the context's next playable one. */
  next() {
    while (this.upNext.length) {
      const [first, ...rest] = this.upNext;
      this.upNext = rest;
      const t = store.byId.get(first.id);
      if (!t || !isPlayable(t)) continue; // deleted or unlinked since: skip it
      this.#remember();
      this.from = 'queue';
      return this.#start(t, playableSources(t)[0], { explicit: false, tried: [] });
    }
    const next = this.upcoming[0];
    if (!next) {
      this.paused = true; // (the queue held only tracks deleted since: nothing more to play)
      this.loading = false;
      return;
    }
    this.playContextAt(next.index);
  }

  /** What prev({ restart: false }) would go back to (or null). */
  peekPrev() {
    for (let i = this.#history.length - 1; i >= 0; i--) {
      const t = store.byId.get(this.#history[i].id);
      if (t && isPlayable(t)) return t;
    }
    const { ids, index } = this.context;
    for (let i = index - 1; i >= 0; i--) {
      const t = store.byId.get(ids[i]);
      if (t && isPlayable(t)) return t;
    }
    return null;
  }

  /**
   * Restarts the track if it's a few seconds in; otherwise goes back to what played before it.
   * `restart: false` always goes back (a swipe to the previous track); with nothing before, it stays.
   */
  prev({ restart = true } = {}) {
    if (restart && this.time > 3) return this.seek(0);
    while (this.#history.length) {
      const h = this.#history.pop();
      const t = store.byId.get(h.id);
      if (!t || !isPlayable(t)) continue;
      // Next comes back to the track you went back from: a queued one is queued again, and the
      // list steps back so its track is next.
      if (this.from === 'queue' && this.currentId) this.upNext = [{ key: ++this.#qkey, id: this.currentId }, ...this.upNext];
      else if (this.from === 'context') this.context = { ...this.context, index: this.context.index - 1 };
      if (h.from === 'context') this.context = { ...h.context, index: h.index };
      this.from = h.from;
      return this.#start(t, playableSources(t)[0], { explicit: false, tried: [] });
    }
    // Nothing played before this: the context's previous track, if there is one.
    const { ids, index } = this.context;
    for (let i = index - 1; i >= 0; i--) {
      const t = store.byId.get(ids[i]);
      if (t && isPlayable(t)) {
        this.context = { ...this.context, index: i };
        this.from = 'context';
        return this.#start(t, playableSources(t)[0], { explicit: false, tried: [] });
      }
    }
    if (restart) this.seek(0);
  }

  seek(sec) {
    const s = Math.max(0, Math.min(sec, this.duration || sec));
    if (this.parked) {
      // (Not loaded yet: Play starts there.)
      this.time = s;
      return this.#keepPosition();
    }
    if (!this.#engine) return;
    this.#engine.seek(s);
    this.time = s;
    this.#keepPosition();
  }

  /**
   * Settings → Playback: YouTube's and SoundCloud's players start tucked away (true) or shown
   * (false), in this browser. Choices made for them with the player button are forgotten, so it
   * applies at once, to the one playing too.
   */
  setHidePlayers(hide) {
    playerWindows.hideByDefault = hide;
    writeKey(HIDE_PLAYERS_KEY, hide);
    const saved = readKey(DOCK_KEY) ?? {};
    delete saved.youtube;
    delete saved.soundcloud;
    writeKey(DOCK_KEY, saved);
    this.dockShown = { ...this.dockShown, youtube: !hide, soundcloud: !hide };
  }

  /** Shows or hides the current source's player window (remembered for that source). */
  toggleDock(show = this.dockHidden) {
    if (!this.dockable) return;
    this.dockShown = { ...this.dockShown, [this.source]: show };
    try {
      const saved = JSON.parse(localStorage.getItem(DOCK_KEY) ?? '{}') ?? {};
      localStorage.setItem(DOCK_KEY, JSON.stringify({ ...saved, [this.source]: show })); // (only what you chose)
    } catch {}
  }

  setVolume(v) {
    this.volume = v;
    if (v > 0) this.muted = false;
    this.#engine?.setVolume(v);
    this.#engine?.setMuted(this.muted);
    try {
      localStorage.setItem(VOLUME_KEY, String(v));
    } catch {}
  }

  toggleMute() {
    this.muted = !this.muted;
    this.#engine?.setMuted(this.muted);
  }

  close() {
    listening.end();
    this.#seq++;
    this.#engine?.stop();
    this.#engine = null;
    this.currentId = null;
    this.source = null;
    this.#snapshot = null;
    this.context = { ids: [], index: -1, label: '', playlistId: null, href: '' };
    this.upNext = [];
    this.#history = [];
    this.time = 0;
    this.duration = 0;
    this.loaded = 0;
    this.paused = true;
    this.loading = false;
    this.parked = false;
  }

  /** Starts `track` from `source` (at `at` seconds). */
  async #start(track, source, { explicit, tried, at = 0 }) {
    // (A Spotify preview is its own half-minute clip: where you were in the track means nothing there.)
    if (source === 'spotify' && spotifyPlayback.previews && !sdkUsable()) at = 0;
    const seq = ++this.#seq;
    this.parked = false;
    this.#startAt = at;
    this.#startedAt = performance.now();
    const engine = this.#engineFor(source);
    if (this.#engine && this.#engine !== engine) this.#engine.stop();
    this.#engine = engine;
    this.sdk = engine instanceof SpotifySdkEngine;
    // (Your account could play it in full, but this page is http://, where browsers won't let it: say so, once.)
    if (source === 'spotify' && !this.sdk && sdkWanted() && spotifySdk.insecure && !this.#httpHinted) {
      this.#httpHinted = true;
      toast(
        'Spotify only plays previews on this page: for full tracks through your Spotify account, open Playlister with https:// (Settings → Playback says how)',
        'wait',
        { duration: 14_000 },
      );
    }
    this.currentId = track.id;
    this.source = source;
    this.#snapshot = { id: track.id, title: track.title, artist: track.artist, album: track.album, playlists: [...(track.playlists ?? [])] };
    this.time = at;
    this.duration = Number(track.duration) || 0;
    this.loaded = 0;
    this.loading = true;
    this.paused = false;
    this.#explicit = explicit;
    this.#tried = [...tried, source];
    if (this.from === 'context') markPlayed(this.context.playlistId);
    // For Stats: a new play, unless this is the same track carrying on from its next source.
    if (!(tried.length && listening.carryOn(track.id, source))) {
      const playlistId = this.from === 'context' ? this.context.playlistId : null;
      listening.begin(track, source, { playlistId, playlist: playlistId ? this.context.label : '' });
    }
    // A music folder on a network share: get this track's file, and the next few, onto this computer first.
    copies.prioritize([track], 3);
    copies.prioritize([...this.upNext.slice(0, 2).map((q) => store.byId.get(q.id)), ...this.upcoming.slice(0, 3).map((u) => u.t)], 2);
    if ('mediaSession' in navigator && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: track.artist, album: track.album });
    }
    try {
      let what = target(track, source);
      if (source === 'spotify' && !track.spotify_status) {
        // Never checked: make sure Spotify will play it before handing it over.
        const status = await spotifyStatusNow(track);
        if (seq !== this.#seq) return;
        if (status && status !== 'ok') throw new Error(spotifyReason({ spotify_status: status }));
      }
      if (source === 'bandcamp') what = (await api(`/bandcamp/stream?url=${encodeURIComponent(what)}`)).stream;
      if (seq !== this.#seq) return;
      await engine.load(what, { at });
      if (seq !== this.#seq) {
        // (Another track was started meanwhile, from another player, or Close was pressed: this one
        // mustn't start now as well.)
        if (engine !== this.#engine) engine.stop();
        return;
      }
      engine.setVolume(this.volume);
      engine.setMuted(this.muted);
    } catch (err) {
      if (seq !== this.#seq) return;
      if (err.sdkFatal) this.#sdkFallback(err.message);
      else this.#failed(err.message);
    }
  }

  /**
   * Spotify can't play through your account here (see spotifysdk.svelte.js): the track carries on,
   * where it was, in Spotify's embedded player, which plays Spotify tracks from now on (this session).
   */
  #sdkFallback(message) {
    const track = this.current;
    if (!track) return;
    toast(`Spotify can’t play full tracks through your account here: ${message}. Spotify’s embedded player plays them instead.`, 'error', {
      duration: 12_000,
    });
    this.#start(track, 'spotify', { explicit: this.#explicit, tried: this.#tried.filter((s) => s !== 'spotify'), at: this.time || this.#startAt });
  }

  /**
   * What Spotify's player says it's playing lasts `d` seconds. Half a minute or less for a track
   * known to be longer: previews only, here (so the track carries on from another source it has, unless
   * Spotify was asked for). The track's full length: full tracks (again). Once per track started.
   */
  #spotifyLength(d) {
    if (this.#lengthChecked === this.#seq) return;
    const track = this.current;
    const known = Number(track?.duration) || 0;
    if (!track || known < 45) return; // (short tracks can't tell a preview from the real thing)
    this.#lengthChecked = this.#seq;
    // (Previews have been 30 s, and 16 s in a logged-out browser lately: anything that short.)
    const preview = d <= 32 && known - d > 10;
    const full = Math.abs(d - known) <= Math.max(5, known * 0.05);
    if (preview && setSpotifyPreviews(true)) {
      toast(
        'Spotify only plays short previews in this browser (for full tracks, log in to Spotify here with Premium). Playlister now plays the YouTube, Bandcamp, SoundCloud or local version first, and looks for YouTube versions of tracks that only have Spotify. (Settings → Playback)',
        'wait',
        { duration: 16_000 },
      );
    } else if (full && setSpotifyPreviews(false)) {
      toast('Spotify plays full tracks in this browser again, so it comes first again');
    }
    if (preview && !this.#explicit) {
      const other = playableSources(track).find((s) => s !== 'spotify');
      if (other) this.#start(track, other, { explicit: false, tried: this.#tried, at: this.#startAt });
    }
  }

  /** A YouTube video didn't start (see engines.js): its other sources first; after two in a row, YouTube last for now. */
  #youtubeStalled() {
    const id = youtubeId(this.current?.youtube);
    if (id) stalledVideos.add(id);
    youtubeTrouble.stalled++;
    if (youtubeTrouble.stalled >= 2 && !youtubeTrouble.on) {
      youtubeTrouble.on = true;
      toast(
        'YouTube isn’t starting videos here right now: it’s probably asking to confirm you’re not a bot, which happens on a VPN. Until a YouTube video plays again, tracks play from their other sources first (YouTube only when there’s nothing else).',
        'wait',
        { duration: 14_000 },
      );
    }
  }

  /** A YouTube video plays: YouTube is fine again. */
  #youtubeStarted() {
    const id = youtubeId(this.current?.youtube);
    if (id) stalledVideos.delete(id);
    youtubeTrouble.stalled = 0;
    if (youtubeTrouble.on) {
      youtubeTrouble.on = false;
      toast('YouTube is playing videos again');
    }
  }

  // ── Link health (server/health.js) ─────────────────────────────────────
  #playedSeq = -1; // the start (#seq) whose link was reported as playing (once)

  /** The track's link plays: the server notes it, and checks the track's other links if they're due. */
  #linkPlayed() {
    if (this.#playedSeq === this.#seq || !this.currentId || !this.source) return;
    this.#playedSeq = this.#seq;
    api('/links/played', { method: 'POST', body: { id: this.currentId, source: this.source, ok: true }, background: true }).catch(() => {});
  }

  /**
   * A link didn't play. A browser can fail for reasons of its own (some get YouTube's refusal for
   * every video), so it isn't taken on trust: the server asks the source, and only its answer marks
   * the link (then the track plays from elsewhere from now on). One that's gone gets a replacement
   * looked for while the track plays from its next source; it arrives through the changes feed.
   */
  #linkFailed(track, source) {
    if (!track || !source) return;
    const id = track.id;
    api('/links/played', { method: 'POST', body: { id, source, ok: false }, background: true })
      .then(({ status }) => {
        if (status && status !== 'ok') store.patchTracks({ [id]: source === 'local' ? { local_status: 'missing' } : { [STATUS_COLUMN[source]]: status } });
        store.followChanges(1500);
      })
      .catch(() => {});
  }

  // ── SoundCloud ───────────────────────────────────────────────────────
  #scSeq = -1; // the start (#seq) SoundCloud's player said what it loaded for
  #scSeconds = 0; // …its full length
  #scReported = -1; // the start whose playing was reported (once)

  /**
   * SoundCloud's player loaded the track: its full length, and whether only a preview plays here
   * (a track for SoundCloud Go+ listeners). A preview: the track carries on from another source it
   * has, unless SoundCloud was asked for; with nothing else, the preview plays.
   */
  #soundcloudSound({ seconds = 0, preview = false } = {}) {
    this.#scSeq = this.#seq;
    this.#scSeconds = seconds;
    const track = this.current;
    if (!preview || !track) return;
    soundcloudAside.add(soundcloudTrack(track.soundcloud));
    const other = !this.#explicit && playableSources(track).find((s) => s !== 'soundcloud' && !this.#tried.includes(s));
    if (other) {
      toast(`SoundCloud only plays a 30-second preview of “${track.title}” here (it’s for SoundCloud Go+ listeners): playing it from ${sourceMeta(other).label} instead`, 'wait', { duration: 9000 });
      this.#start(track, other, { explicit: false, tried: this.#tried, at: this.#startAt });
    } else {
      toast(`SoundCloud only plays a 30-second preview of “${track.title}” here (it’s for SoundCloud Go+ listeners)`, 'wait', { duration: 9000 });
    }
  }

  /**
   * A SoundCloud track plays: it plays here (if it was thought not to, that's put right), and the
   * track gets its length if it has none (SoundCloud's link details don't say; its player does).
   * Once per start.
   */
  #soundcloudStarted() {
    if (this.#scReported === this.#seq) return;
    this.#scReported = this.#seq;
    const track = this.current;
    const link = soundcloudTrack(track?.soundcloud);
    if (!track || !link) return;
    soundcloudAside.delete(link);
    const seconds = this.#scSeq === this.#seq ? this.#scSeconds : 0;
    const wantLength = !(Number(track.duration) > 0) && seconds > 0;
    if (!wantLength && track.soundcloud_status === 'ok') return;
    api('/tracks/soundcloud-played', { method: 'POST', body: { id: track.id, link, seconds }, background: true }).catch(() => {});
  }

  /**
   * SoundCloud's player couldn't play the track ('error': it showed an error; 'stalled': it never
   * started; 'blocked': not in this country): its other sources first this session. (Whether it's
   * gone is asked of SoundCloud, like any link that doesn't play: see #linkFailed.)
   */
  #soundcloudFailed() {
    const link = soundcloudTrack(this.current?.soundcloud);
    if (link) soundcloudAside.add(link);
  }

  /** A source failed: try the next one the track has (unless that source was asked for). */
  #failed(message, { stalled = false } = {}) {
    const track = this.current;
    const label = sourceMeta(this.source ?? '').label;
    this.#linkFailed(track, this.source);
    const next = !this.#explicit && track ? playableSources(track).find((s) => !this.#tried.includes(s)) : null;
    if (next) {
      toast(`Couldn’t play from ${label}: ${message}. Trying ${sourceMeta(next).label}…`, 'error');
      this.#start(track, next, { explicit: false, tried: this.#tried, at: this.#startAt });
    } else {
      // (Nothing else to play it from: a YouTube video can be swapped for another right here.)
      // (A video that didn't start can usually be watched on YouTube itself, after signing in there;
      // likewise a SoundCloud track on SoundCloud.)
      const action =
        this.source === 'youtube' && track
          ? stalled
            ? { label: 'Watch on YouTube', run: () => window.open(`https://www.youtube.com/watch?v=${youtubeId(track.youtube)}`, '_blank', 'noopener') }
            : { label: 'Find another video', run: () => playerHooks.findOnYouTube?.(track) }
          : this.source === 'soundcloud' && soundcloudTrack(track?.soundcloud)
            ? { label: 'Open on SoundCloud', run: () => window.open(soundcloudTrack(track.soundcloud), '_blank', 'noopener') }
            : null;
      // (Listening to a list: on to the next track, a few in a row at most, rather than stop.)
      const onward = !this.#explicit && this.hasNext && this.#failsInRow < 3;
      toast(`Couldn’t play “${track?.title ?? 'this track'}” from ${label}: ${message}${onward ? '. Playing the next one' : ''}`, 'error', {
        action,
        duration: action ? 10_000 : 0,
      });
      this.loading = false;
      this.paused = true;
      if (onward) {
        this.#failsInRow++;
        this.next();
      }
    }
  }

  #ended() {
    listening.end();
    if (this.hasNext) this.next();
    else this.paused = true;
  }

}

/** What the player offers that lives in actions.js (which imports the player): set there. */
export const playerHooks = { findOnYouTube: null };

export const player = new Player();
