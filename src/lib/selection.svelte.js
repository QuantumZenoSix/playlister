import { SvelteSet } from 'svelte/reactivity';

/**
 * Multi-select for the track list. Rows are identified by `pos` (their 1-based position in the
 * current view), so a playlist that contains the same track twice still works.
 */
class Selection {
  keys = new SvelteSet();
  anchor = null;
  /** The track at a position of the current view (App.svelte sets it): what each pick remembers. */
  idAt = () => null;
  #ids = new Map(); // pos → the track picked there

  #add(pos, idAt = this.idAt) {
    this.keys.add(pos);
    this.#ids.set(pos, idAt(pos));
  }
  #delete(pos) {
    this.keys.delete(pos);
    this.#ids.delete(pos);
  }

  /**
   * The list changed under the selection (Spotify Sync, another device, a move): each pick follows
   * its track (to the copy nearest where it was, if it's there twice), and goes when its track has.
   * `tracks`: the view's tracks by position, filters aside.
   */
  follow(tracks) {
    if (!this.keys.size) return;
    const lost = [...this.keys].filter((p) => (tracks[p - 1]?.id ?? null) !== this.#ids.get(p));
    if (!lost.length) return;
    const where = new Map();
    tracks.forEach((t, i) => {
      if (!where.has(t.id)) where.set(t.id, []);
      where.get(t.id).push(i + 1);
    });
    const picks = [...this.keys].filter((p) => !lost.includes(p)).map((p) => [p, this.#ids.get(p)]);
    const taken = new Set(picks.map(([p]) => p));
    for (const p of lost) {
      const id = this.#ids.get(p);
      const free = (where.get(id) ?? []).filter((q) => !taken.has(q));
      if (!free.length) continue;
      const best = free.reduce((a, b) => (Math.abs(b - p) < Math.abs(a - p) ? b : a));
      taken.add(best);
      picks.push([best, id]);
    }
    const anchorId = this.anchor != null ? this.#ids.get(this.anchor) : null;
    const anchorKept = this.anchor != null && !lost.includes(this.anchor);
    this.keys.clear();
    this.#ids.clear();
    for (const [p, id] of picks) {
      this.keys.add(p);
      this.#ids.set(p, id);
    }
    this.anchor = anchorKept ? this.anchor : (picks.find(([, id]) => id === anchorId)?.[0] ?? null);
  }

  get size() {
    return this.keys.size;
  }

  has = (pos) => this.keys.has(pos);

  clear() {
    this.keys.clear();
    this.#ids.clear();
    this.anchor = null;
  }

  /** Picks these positions. `idAt`: their tracks, when the list is about to change (a move). */
  set(list, idAt = this.idAt) {
    this.keys.clear();
    this.#ids.clear();
    for (const p of list) this.#add(p, idAt);
    this.anchor = list.at(-1) ?? null;
  }

  /** Click semantics like a file manager: plain = only this, Ctrl/⌘ = toggle, Shift = range. */
  click(pos, e, rows) {
    const additive = e.metaKey || e.ctrlKey;
    if (e.shiftKey && this.anchor != null) {
      const order = rows.map((r) => r.pos);
      const i = order.indexOf(this.anchor);
      const j = order.indexOf(pos);
      if (i >= 0 && j >= 0) {
        const anchor = this.anchor; // (ranges keep starting from it)
        if (!additive) this.clear();
        for (const p of order.slice(Math.min(i, j), Math.max(i, j) + 1)) this.#add(p);
        this.anchor = anchor;
        return;
      }
    }
    if (additive) {
      if (this.keys.has(pos)) this.#delete(pos);
      else this.#add(pos);
    } else {
      this.clear();
      this.#add(pos);
    }
    this.anchor = pos;
  }

  /** Adds or removes one row (touch, while selecting). */
  toggle(pos) {
    if (this.keys.has(pos)) this.#delete(pos);
    else this.#add(pos);
    this.anchor = pos;
  }

  /** Selected rows among `visible`, in display order. */
  rows(visible) {
    return this.keys.size ? visible.filter((r) => this.keys.has(r.pos)) : [];
  }
}

export const selection = new Selection();
