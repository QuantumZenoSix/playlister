import { api } from './api.js';
import { store } from './store.svelte.js';
import { isPlayable, onlyPreview, playableSources } from './player.svelte.js';
import { youtubeBlocked } from './sources.js';
import { later } from './later.js';

/**
 * Quiet YouTube linking: when a playlist is open, its tracks with nothing to play first get the
 * links of another copy of the same song in the library, if there is one; the rest are searched on
 * YouTube in the background and linked when there's a clear match. No prompts or review; the
 * playlist header shows a one-line note while it runs (links arrive through the store's changes
 * feed). The server remembers every search, so a
 * track is only ever searched once.
 */
class QuietLinker {
  progress = $state.raw(null); // { playlistId, total, done, linked, checking, status, error, links, statuses }
  #asked = new Set(); // what's been sent this session: `s:<id>` (search) / `c:<id>` (check Spotify first)
  #timer = null; // cancel() for the next poll (see later.js)

  /** Looks at the open playlist; sends anything new to the server. */
  consider(list) {
    if (!list) return;
    const trackIds = [];
    const checkIds = [];
    for (const id of new Set(list.ids)) {
      const t = store.byId.get(id);
      if (!t || (t.youtube && !youtubeBlocked(t)) || !t.title) continue; // (a video that won't play here doesn't count)
      // (When Spotify only plays previews here, a track it alone plays counts as nothing to play.)
      if (!isPlayable(t) || onlyPreview(t)) {
        if (!this.#asked.has(`s:${id}`)) trackIds.push(id);
      } else if (t.spotify && !t.spotify_status && playableSources(t).join() === 'spotify' && !this.#asked.has(`c:${id}`)) {
        // Only an unchecked Spotify link: if Spotify won't play it, the track has nothing to play.
        checkIds.push(id);
      }
    }
    if (!trackIds.length && !checkIds.length) return;
    trackIds.forEach((id) => this.#asked.add(`s:${id}`));
    checkIds.forEach((id) => this.#asked.add(`c:${id}`));
    this.#send(list.id, trackIds, checkIds);
  }

  async #send(playlistId, trackIds, checkIds) {
    try {
      const p = await api('/autolink/quiet', { method: 'POST', body: { playlistId, trackIds, checkIds }, background: true });
      if (p?.id) this.#update(p);
    } catch {
      [...trackIds.map((id) => `s:${id}`), ...checkIds.map((id) => `c:${id}`)].forEach((k) => this.#asked.delete(k)); // try again later
    }
  }

  async #poll() {
    try {
      const { quiet } = await api('/autolink/quiet', { background: true });
      this.#update(quiet);
    } catch {
      this.#schedule(4000);
    }
  }

  /** Progress for the note; the links themselves reach the page through store.followChanges(). */
  #update(p) {
    if (!p) return;
    const started = p.id !== this.progress?.id;
    this.progress = p;
    if (started) store.followChanges(1500);
    if (p.status === 'running') this.#schedule(1500);
    else store.followChanges(0); // pick up the last links
  }

  #schedule(ms) {
    this.#timer?.();
    this.#timer = later(() => this.#poll(), ms);
  }
}

export const quiet = new QuietLinker();
