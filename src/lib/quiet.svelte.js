import { api } from './api.js';
import { store } from './store.svelte.js';
import { isPlayable, playableSources } from './player.svelte.js';

/**
 * Quiet YouTube linking: when a playlist is open, its tracks with nothing to play are searched on
 * YouTube in the background and linked when there's a clear match. No prompts or review; the
 * playlist header shows a one-line note while it runs. The server remembers every search, so a
 * track is only ever searched once.
 */
class QuietLinker {
  progress = $state.raw(null); // { playlistId, total, done, linked, checking, status, error, links, statuses }
  #asked = new Set(); // what's been sent this session: `s:<id>` (search) / `c:<id>` (check Spotify first)
  #applied = new Set();
  #timer = 0;

  /** Looks at the open playlist; sends anything new to the server. */
  consider(list) {
    if (!list) return;
    const trackIds = [];
    const checkIds = [];
    for (const id of new Set(list.ids)) {
      const t = store.byId.get(id);
      if (!t || t.youtube || !t.title) continue;
      if (!isPlayable(t)) {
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
      const p = await api('/autolink/quiet', { method: 'POST', body: { playlistId, trackIds, checkIds } });
      if (p?.id) this.#update(p);
    } catch {
      [...trackIds.map((id) => `s:${id}`), ...checkIds.map((id) => `c:${id}`)].forEach((k) => this.#asked.delete(k)); // try again later
    }
  }

  async #poll() {
    try {
      const { quiet } = await api('/autolink/quiet');
      this.#update(quiet);
    } catch {
      this.#schedule(4000);
    }
  }

  #update(p) {
    if (!p) return;
    if (p.id !== this.progress?.id) this.#applied.clear();
    // Apply what the server saved: new YouTube links and Spotify statuses.
    const changes = {};
    for (const [id, youtube] of Object.entries(p.links ?? {})) {
      if (!this.#applied.has(`y:${id}`)) {
        this.#applied.add(`y:${id}`);
        changes[id] = { ...changes[id], youtube };
      }
    }
    for (const [id, s] of Object.entries(p.statuses ?? {})) {
      if (!this.#applied.has(`c:${id}`)) {
        this.#applied.add(`c:${id}`);
        changes[id] = { ...changes[id], spotify_status: s, ...(s !== 'ok' && { spotifyLocked: false }) };
      }
    }
    store.patchTracks(changes);
    this.progress = p;
    if (p.status === 'running') this.#schedule(1500);
    else if (p.linked) store.refresh(); // settle everything once it's done
  }

  #schedule(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#poll(), ms);
  }
}

export const quiet = new QuietLinker();
