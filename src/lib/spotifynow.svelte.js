import { api } from './api.js';
import { store } from './store.svelte.js';

/**
 * What you're playing on Spotify (or played last), once your Spotify account is connected.
 * Looked up when the Add track menu is about to open, at most every 15 s.
 */
class SpotifyNow {
  current = $state.raw(null); // { track: { id, title, artist, album, duration, art, url }, playing, playedAt, libraryId }
  #at = 0;
  #pending = null;

  /** Spotify has answered at least once (what's playing may be a little old, but it's something). */
  get known() {
    return this.#at > 0;
  }

  refresh(force = false) {
    if (!store.info.spotifyUser?.connected) {
      this.current = null;
      return Promise.resolve(null);
    }
    if (!force && Date.now() - this.#at < 15_000) return Promise.resolve(this.current);
    this.#pending ??= api('/spotify/now', { background: true })
      .then(
        (r) => (this.current = r?.track ? r : null),
        () => (this.current = null),
      )
      .finally(() => {
        this.#at = Date.now();
        this.#pending = null;
      });
    return this.#pending;
  }
}

export const spotifyNow = new SpotifyNow();
