import { api } from './api.js';
import { store } from './store.svelte.js';
import { toast } from './toast.svelte.js';

/** Follows the server's background job (finding YouTube links for a playlist). */
class Jobs {
  current = $state.raw(null);
  #timer = 0;
  #saved = 0;

  async poll() {
    try {
      const { job } = await api('/jobs/current');
      this.#apply(job);
    } catch {
      this.#schedule(3000);
    }
  }

  /** { playlistId } or { trackIds } */
  async startYouTube(body) {
    const job = await api('/youtube/find', { method: 'POST', body });
    this.#saved = 0;
    this.#apply(job);
    return job;
  }

  async cancel() {
    const { job } = await api('/jobs/current/cancel', { method: 'POST' });
    this.#apply(job);
  }

  dismiss() {
    this.current = null;
  }

  #apply(job) {
    const wasRunning = this.current?.status === 'running';
    if (job && job.status !== 'running' && !wasRunning) {
      // A job that finished before this page loaded isn't news.
      this.current = this.current?.id === job.id ? job : null;
      return;
    }
    this.current = job;
    if (!job) return;
    if (job.saved !== this.#saved) {
      this.#saved = job.saved;
      store.refresh();
    }
    if (job.status === 'running') return this.#schedule(1000);
    if (wasRunning) {
      store.refresh();
      if (job.status === 'error') toast(job.error, 'error');
      else toast(`Found YouTube links for ${job.found} of ${job.total} tracks in ${job.label}`);
    }
  }

  #schedule(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.poll(), ms);
  }
}

export const jobs = new Jobs();
