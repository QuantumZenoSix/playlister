import { api } from './api.js';
import { toast } from './toast.svelte.js';
import { ui } from './ui.svelte.js';
import { sourceMeta } from './sources.js';

/**
 * Follows the server's auto-link job (YouTube or Spotify). While it runs, a chip shows progress;
 * once it's done, its matches wait (even across reloads) until they're reviewed or discarded.
 */
class Jobs {
  current = $state.raw(null);
  #timer = 0;

  async poll() {
    try {
      const { job } = await api('/jobs/current');
      this.update(job);
    } catch {
      this.#schedule(3000);
    }
  }

  /** source: 'youtube' | 'spotify'; target: { playlistId } | { trackIds } | { all: true } */
  async start(source, target) {
    const job = await api('/autolink/start', { method: 'POST', body: { source, ...target } });
    this.update(job);
    return job;
  }

  async cancel() {
    const { job } = await api('/jobs/current/cancel', { method: 'POST' });
    this.update(job);
  }

  async discard() {
    await api('/autolink/discard', { method: 'POST' });
    this.update(null);
  }

  /** Applies a job view from the server (kept while running or while matches await review). */
  update(job) {
    const wasRunning = this.current?.status === 'running';
    this.current = job && (job.status === 'running' || job.pending > 0) ? job : null;
    if (job?.status === 'running') return this.#schedule(1000);
    if (!wasRunning || !job) return;
    const label = sourceMeta(job.source).label;
    if (job.status === 'error') toast(job.error, 'error');
    else if (job.pending) {
      const very = job.veryclose ? `, ${job.veryclose} very close` : '';
      toast(`${label} matches for ${job.label} are ready: ${job.clear} clear${very}, ${job.close + job.weak} unsure`, 'info', {
        action: { label: 'Review', run: () => (ui.review = true) },
      });
    } else if (job.fine && !job.none) toast(`Every track checked in ${job.label} already plays on ${label}`);
    else toast(`No ${label} matches found for ${job.label}${job.fine ? ` (${job.fine} already play on ${label})` : ''}`);
  }

  #schedule(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.poll(), ms);
  }
}

export const jobs = new Jobs();
