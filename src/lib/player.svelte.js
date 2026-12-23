import { store } from './store.svelte.js';
import { toast } from './toast.svelte.js';
import { api } from './api.js';
import { bandcampTrack, sourceMeta, spotifyBlocked, spotifyReason, spotifyTrackId, youtubeId } from './sources.js';
import { spotifyStatusNow } from './spotifycheck.js';
import { AudioEngine, SpotifyEngine, YouTubeEngine } from './engines.js';

/** Sources the player can use, in order of preference (the order of the Sources column). */
export const PLAY_ORDER = ['spotify', 'youtube', 'bandcamp', 'local'];

/** What to hand the engine for `source` (null if the track can't play from it). */
function target(t, source) {
  if (!t) return null;
  if (source === 'spotify') {
    if (spotifyBlocked(t)) return null; // Spotify won't play it here
    const id = spotifyTrackId(t.spotify);
    return id ? `spotify:track:${id}` : null;
  }
  if (source === 'youtube') return youtubeId(t.youtube);
  if (source === 'bandcamp') return bandcampTrack(t.bandcamp);
  if (source === 'local') return t.local && t.local_status === 'ok' ? `/api/local/${encodeURIComponent(t.id)}` : null;
  return null;
}

export const playableSources = (t) => PLAY_ORDER.filter((s) => target(t, s));
export const canPlayFrom = (t, source) => Boolean(target(t, source));
export const isPlayable = (t) => playableSources(t).length > 0;

const VOLUME_KEY = 'playlister:volume';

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
 * Plays tracks from Spotify, YouTube, Bandcamp or a local file. A new track plays from the first
 * source it has in PLAY_ORDER (unless one is asked for); resuming keeps the source it was using.
 * The queue is whatever list you started playing from.
 */
class Player {
  currentId = $state(null);
  source = $state(null); // the source the current track is playing from
  paused = $state(true);
  loading = $state(false);
  time = $state(0);
  duration = $state(0);
  volume = $state(savedVolume());
  muted = $state(false);
  dockHidden = $state(false); // the YouTube/Spotify player window, tucked away
  queue = $state.raw([]);
  #snapshot = $state.raw(null); // keeps the now-playing info if the track is deleted
  #engine = null;
  #engines = {};
  #hosts = null;
  #seq = 0;
  #tried = [];
  #explicit = false;

  current = $derived(store.byId.get(this.currentId) ?? this.#snapshot);
  hasNext = $derived(this.currentId !== null && this.queue.indexOf(this.currentId) < this.queue.length - 1);
  /** Spotify's embed has no volume control. */
  volumeControl = $derived(this.source !== 'spotify');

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
  }

  /** Where the YouTube and Spotify players live (the dock). */
  attachHosts(hosts) {
    this.#hosts = hosts;
  }

  #engineFor(source) {
    const kind = source === 'youtube' || source === 'spotify' ? source : 'audio';
    if (this.#engines[kind]) return this.#engines[kind];
    const self = this;
    let engine;
    const on = {
      state(paused) {
        if (self.#engine !== engine) return;
        self.paused = paused;
        if (!paused) self.loading = false;
      },
      time(t, d) {
        if (self.#engine !== engine) return;
        self.time = t;
        if (d) self.duration = d;
      },
      ended() {
        if (self.#engine === engine) self.#ended();
      },
      error(message) {
        if (self.#engine === engine) self.#failed(message);
      },
    };
    if (kind === 'youtube') engine = new YouTubeEngine(on, this.#hosts.youtube);
    else if (kind === 'spotify') engine = new SpotifyEngine(on, this.#hosts.spotify);
    else engine = new AudioEngine(on);
    return (this.#engines[kind] = engine);
  }

  /** Starts `track` (from `source`, or its first playable one); `list` becomes the queue. */
  play(track, list = store.visible.map((r) => r.t), { source = null } = {}) {
    const sources = playableSources(track);
    const src = source && sources.includes(source) ? source : sources[0];
    if (!src) {
      toast(`Nothing to play for “${track?.title || 'this track'}”: add a local file or a link`, 'error');
      return;
    }
    const ids = list.filter(isPlayable).map((t) => t.id);
    this.queue = ids.includes(track.id) ? ids : [track.id];
    this.#start(track, src, { explicit: Boolean(source), tried: [] });
  }

  /**
   * Play/pause. The current track resumes from the source it was using; a different track (or an
   * explicitly different source) starts fresh.
   */
  toggle(track, source = null) {
    if (track && (track.id !== this.currentId || (source && source !== this.source))) {
      return this.play(track, undefined, { source });
    }
    if (!this.currentId || !this.#engine) return;
    if (this.paused) this.#engine.play();
    else this.#engine.pause();
  }

  next() {
    this.#step(1);
  }

  prev() {
    if (this.time > 3) this.seek(0);
    else this.#step(-1);
  }

  seek(sec) {
    if (!this.#engine) return;
    const s = Math.max(0, Math.min(sec, this.duration || sec));
    this.#engine.seek(s);
    this.time = s;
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
    this.#seq++;
    this.#engine?.stop();
    this.#engine = null;
    this.currentId = null;
    this.source = null;
    this.#snapshot = null;
    this.queue = [];
    this.time = 0;
    this.duration = 0;
    this.paused = true;
    this.loading = false;
  }

  async #start(track, source, { explicit, tried }) {
    const seq = ++this.#seq;
    const engine = this.#engineFor(source);
    if (this.#engine && this.#engine !== engine) this.#engine.stop();
    this.#engine = engine;
    this.currentId = track.id;
    this.source = source;
    this.#snapshot = { id: track.id, title: track.title, artist: track.artist, album: track.album, playlists: [...(track.playlists ?? [])] };
    this.time = 0;
    this.duration = Number(track.duration) || 0;
    this.loading = true;
    this.paused = false;
    this.#explicit = explicit;
    this.#tried = [...tried, source];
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
      await engine.load(what);
      if (seq !== this.#seq) return;
      engine.setVolume(this.volume);
      engine.setMuted(this.muted);
    } catch (err) {
      if (seq === this.#seq) this.#failed(err.message);
    }
  }

  /** A source failed: try the next one the track has (unless that source was asked for). */
  #failed(message) {
    const track = this.current;
    const label = sourceMeta(this.source ?? '').label;
    const next = !this.#explicit && track ? playableSources(track).find((s) => !this.#tried.includes(s)) : null;
    if (next) {
      toast(`Couldn’t play from ${label}: ${message}. Trying ${sourceMeta(next).label}…`, 'error');
      this.#start(track, next, { explicit: false, tried: this.#tried });
    } else {
      toast(`Couldn’t play “${track?.title ?? 'this track'}” from ${label}: ${message}`, 'error');
      this.loading = false;
      this.paused = true;
    }
  }

  #ended() {
    if (this.hasNext) this.next();
    else this.paused = true;
  }

  #step(dir) {
    const id = this.queue[this.queue.indexOf(this.currentId) + dir];
    const track = id && store.byId.get(id);
    if (track && isPlayable(track)) this.#start(track, playableSources(track)[0], { explicit: false, tried: [] });
    else if (dir < 0) this.seek(0);
  }
}

export const player = new Player();
