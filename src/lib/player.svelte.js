import { store } from './store.svelte.js';
import { toast } from './toast.svelte.js';

export const isPlayable = (t) => Boolean(t?.local) && t.local_status === 'ok';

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

/** Plays local files through the API; the queue is whatever list you started playing from. */
class Player {
  currentId = $state(null);
  paused = $state(true);
  time = $state(0);
  duration = $state(0);
  volume = $state(savedVolume());
  muted = $state(false);
  queue = $state.raw([]);
  #snapshot = $state.raw(null); // keeps the now-playing info if the track leaves the export
  #audio = null;

  current = $derived(store.byId.get(this.currentId) ?? this.#snapshot);
  hasNext = $derived(this.currentId !== null && this.queue.indexOf(this.currentId) < this.queue.length - 1);

  get audio() {
    if (this.#audio) return this.#audio;
    const a = (this.#audio = new Audio());
    a.preload = 'auto';
    a.volume = this.volume;
    a.addEventListener('play', () => (this.paused = false));
    a.addEventListener('pause', () => (this.paused = true));
    a.addEventListener('timeupdate', () => (this.time = a.currentTime));
    a.addEventListener('durationchange', () => (this.duration = Number.isFinite(a.duration) ? a.duration : 0));
    a.addEventListener('ended', () => (this.hasNext ? this.next() : (this.paused = true)));
    a.addEventListener('error', () => {
      if (!this.currentId || !a.getAttribute('src')) return;
      toast(`Can’t play “${this.current?.title ?? 'this file'}” — your browser may not support the format.`, 'error');
    });
    this.#setupMediaSession(a);
    return a;
  }

  play(track, list = store.visible.map((r) => r.t)) {
    if (!isPlayable(track)) return;
    const ids = list.filter(isPlayable).map((t) => t.id);
    this.queue = ids.includes(track.id) ? ids : [track.id];
    this.#load(track);
  }

  toggle(track) {
    if (track && track.id !== this.currentId) return this.play(track);
    if (!this.currentId) return;
    const a = this.audio;
    if (a.paused) a.play().catch(() => {});
    else a.pause();
  }

  next() {
    this.#step(1);
  }

  prev() {
    if (this.audio.currentTime > 3) this.audio.currentTime = 0;
    else this.#step(-1);
  }

  seek(sec) {
    if (this.duration) this.audio.currentTime = Math.min(Math.max(0, sec), this.duration);
  }

  setVolume(v) {
    this.volume = v;
    if (v > 0) this.muted = false;
    this.audio.volume = v;
    this.audio.muted = this.muted;
    try {
      localStorage.setItem(VOLUME_KEY, String(v));
    } catch {}
  }

  toggleMute() {
    this.muted = !this.muted;
    this.audio.muted = this.muted;
  }

  close() {
    if (this.#audio) {
      this.#audio.pause();
      this.#audio.removeAttribute('src');
      this.#audio.load();
    }
    this.currentId = null;
    this.#snapshot = null;
    this.queue = [];
    this.time = 0;
    this.duration = 0;
  }

  #load(track) {
    this.currentId = track.id;
    this.#snapshot = {
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      playlists: [...track.playlists],
    };
    this.time = 0;
    this.duration = 0;
    const a = this.audio;
    a.src = `/api/local/${encodeURIComponent(track.id)}`;
    a.play().catch(() => {});
    if ('mediaSession' in navigator && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
      });
    }
  }

  #step(dir) {
    const id = this.queue[this.queue.indexOf(this.currentId) + dir];
    const track = id && store.byId.get(id);
    if (track && isPlayable(track)) this.#load(track);
    else if (dir < 0) this.audio.currentTime = 0;
  }

  #setupMediaSession(a) {
    if (!('mediaSession' in navigator)) return;
    const on = (action, fn) => {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch {}
    };
    on('play', () => a.play().catch(() => {}));
    on('pause', () => a.pause());
    on('previoustrack', () => this.prev());
    on('nexttrack', () => this.next());
    on('seekto', (d) => this.seek(d.seekTime));
  }
}

export const player = new Player();
