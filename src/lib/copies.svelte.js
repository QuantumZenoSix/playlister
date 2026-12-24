import { api } from './api.js';
import { store } from './store.svelte.js';
import { toast } from './toast.svelte.js';

/**
 * Copies of local files on this computer, for a music folder on a network share (see
 * server/localcopies.js): their progress for the sidebar and Settings, and telling the server what
 * to copy first (what's playing and coming up, the playlist on screen).
 */
const TOLD_KEY = 'playlister:copies-told';
const remembered = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** How many waiting files the copying window lists. */
const LIST = 60;

class Copies {
  /**
   * { status, remote, fs, source, files, copied, bytes, bytesCopied, speed, eta, error, mode, free,
   *   folder, current: { key, done, size, why } | null, queued, next?: [{ key, why, size }],
   *   fromShare: [key], other, scanning }
   */
  view = $state.raw(null);
  #timer = 0;
  #wasCopying = false;
  #watching = 0; // copying windows open: list what's next, and follow it more closely

  /** Copying is on for this music folder. */
  get on() {
    return Boolean(this.view && this.view.status !== 'off' && this.view.files > 0);
  }

  async refresh() {
    try {
      this.#update(await api(`/local-copies${this.#watching ? `?next=${LIST}` : ''}`, { background: true }));
    } catch {
      this.#schedule(30_000);
    }
  }

  /** While a copying window is open: what's next is listed, and the progress followed every second and a half. → stop watching */
  watch() {
    this.#watching++;
    this.refresh();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.#watching--;
    };
  }

  /** { mode } | { paused } | { remove: true } */
  async set(body) {
    const v = await api('/local-copies', { method: 'POST', body });
    if (this.#watching) await this.refresh(); // (with what's next)
    else this.#update(v);
  }

  /** Copy these tracks' files first (3: playing, 2: coming up, 1: on screen). */
  prioritize(tracks, priority) {
    if (!this.on || this.view.status === 'done') return;
    const ids = tracks.filter((t) => t?.local && !t.local_copy).map((t) => t.id);
    if (ids.length) api('/local-copies/prioritize', { method: 'POST', body: { trackIds: ids, priority }, background: true }).catch(() => {});
  }

  #update(v) {
    const before = this.view;
    this.view = v;
    const copying = v.status === 'copying' || v.status === 'waiting' || v.status === 'idle';
    // The first time: say what's happening and why (once per browser).
    if (this.on && v.remote && v.copied < v.files && !remembered(TOLD_KEY)) {
      try {
        localStorage.setItem(TOLD_KEY, '1');
      } catch {}
      toast(
        `Your music folder is on a network share (${v.source || v.fs}), which is slow to read from, so Playlister is copying the ${v.files} local files your tracks use to this computer (${gb(v.bytes)}), in the background: what you play first. They then start instantly, and play even when the share isn’t there. Settings → Local music folder.`,
        'wait',
        { duration: 20_000 },
      );
    }
    if (this.#wasCopying && v.status === 'done' && before?.status !== 'done') {
      toast(`All ${v.files} local files are on this computer now: they play instantly, even without the share`);
    }
    this.#wasCopying = copying;
    if (copying && before?.copied !== v.copied) store.followChanges(0); // their tracks' "copied" marks
    // (Copies on but not started yet, as right after the server starts: soon again.)
    const starting = v.status === 'off' && v.mode && v.mode !== 'off';
    this.#schedule(this.#watching ? 1500 : copying ? 3000 : starting ? 5000 : 60_000);
  }

  #schedule(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.refresh(), ms);
  }
}

/** Bytes as "1.1 GB" / "350 MB". */
export function gb(bytes) {
  if (!bytes) return '0 MB';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

export const copies = new Copies();
