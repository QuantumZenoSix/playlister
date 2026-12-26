import { api } from './api.js';
import { store } from './store.svelte.js';
import { toast } from './toast.svelte.js';
import { later } from './later.js';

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
  #timer = null; // cancel() for the next poll (see later.js)
  #wasCopying = false;
  #watching = 0; // copying windows open: list what's next, and follow it more closely

  /** Copying is on for this music folder. */
  get on() {
    return Boolean(this.view && this.view.status !== 'off' && this.view.files > 0);
  }

  /**
   * Not known yet whether copying is on: the page has only just asked, or the server hasn't
   * looked at the music folder yet (just started). Then a file isn't read from the music folder
   * when it needn't be (see waveform.svelte.js): it may be on a network share.
   */
  get unsure() {
    const v = this.view;
    return !v || (v.status === 'off' && Boolean(v.mode) && v.mode !== 'off' && !v.looked);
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

  /**
   * Where a track's local file plays from, when copies are on ('' otherwise): its copy here, or the
   * share, and what copying is doing about it right now. From the server's latest word (refreshed
   * while copying, and when a file gets copied), so it never says "being copied" once it's done.
   */
  note(track) {
    if (!track?.local) return '';
    // (All of them copied: this one too, even if its mark hasn't reached the page yet.)
    if (track.local_copy || (this.on && this.view.status === 'done')) return 'Plays from its copy on this computer';
    if (!this.on) return '';
    const v = this.view;
    if (v.current?.key === track.local) {
      const pct = v.current.size > 0 ? Math.min(99, Math.floor((v.current.done / v.current.size) * 100)) : null;
      return `Plays from the network share: being copied here now${pct === null ? '' : ` (${pct}%)`}`;
    }
    if (v.status === 'paused') return 'Plays from the network share: not copied here yet (copying is paused)';
    if (v.status === 'full') return 'Plays from the network share: not copied here (no room left on this computer)';
    return 'Plays from the network share: not copied here yet';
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
    // A file got copied (or a copy dropped): its tracks' "copied" marks. Whatever copying is doing
    // now: the last file leaves it "done", and a file saved as it played can be copied while
    // copying is paused.
    if (before && before.copied !== v.copied) store.followChanges(0);
    // (Copies on but not started yet, as right after the server starts: soon again. A file playing
    // from the share is saved as it goes by: followed as closely as copying.)
    const starting = v.status === 'off' && v.mode && v.mode !== 'off';
    this.#schedule(this.#watching ? 1500 : copying || v.fromShare?.length ? 3000 : starting ? 5000 : 60_000);
  }

  #schedule(ms) {
    this.#timer?.();
    this.#timer = later(() => this.refresh(), ms);
  }
}

/** Bytes as "1.1 GB" / "350 MB". */
export function gb(bytes) {
  if (!bytes) return '0 MB';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

export const copies = new Copies();
