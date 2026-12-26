import { api } from './api.js';
import { toast } from './toast.svelte.js';
import { ui } from './ui.svelte.js';
import { sourceMeta } from './sources.js';
import { fmtCount, fmtWait } from './util.js';
import { later } from './later.js';

/**
 * Follows the server's auto-link job (YouTube or Spotify). While it runs, a chip shows progress;
 * once it's done, its matches wait (even across reloads) until they're reviewed or discarded.
 */
const HIDDEN_KEY = 'playlister:job-hidden';

class Jobs {
  current = $state.raw(null);
  /** The job whose chip you closed (its matches stay: ⋯ → Review … matches). */
  hiddenId = $state(read(HIDDEN_KEY));
  #timer = null; // cancel() for the next poll (see later.js)

  /** Hides the chip without throwing the matches away. */
  hide() {
    this.hiddenId = this.current?.id ?? null;
    try {
      localStorage.setItem(HIDDEN_KEY, this.hiddenId ?? '');
    } catch {}
  }

  async poll() {
    try {
      const { job } = await api('/jobs/current', { background: true });
      this.update(job);
    } catch {
      this.#schedule(3000);
    }
  }

  /** source: 'youtube' | 'spotify'; target: { playlistId } | { trackIds } | { all: true }, plus fresh: search again */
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
    // Paused because a service asked us to slow down: say so once (the chip counts down).
    if (job?.waiting && !this.current?.waiting) {
      toast(
        `${job.waiting.service} asked Playlister to slow down: the ${sourceMeta(job.source).label} search pauses for about ${fmtWait(job.waiting.seconds)}, then carries on by itself`,
        'wait',
        { duration: 6000 },
      );
    }
    this.current = job && (job.status === 'running' || job.pending > 0) ? job : null;
    if (job?.status === 'running') return this.#schedule(1000);
    if (!wasRunning || !job) return;
    const label = sourceMeta(job.source).label;
    if (job.status === 'error') toast(job.error, 'error');
    else if (job.unsearched) {
      // The service asked for a long wait: some tracks weren't searched.
      const n = job.unsearched;
      toast(
        `${job.blocked?.service ?? label} asked Playlister to wait ${fmtWait(job.blocked?.seconds ?? 0)} before searching again, so ${fmtCount(n)} ${n === 1 ? 'track' : 'tracks'} in ${job.label} ${n === 1 ? 'wasn’t' : 'weren’t'} searched. Auto-link again after that to search ${n === 1 ? 'it' : 'them'}${job.pending ? '; what was found is ready to review' : ''}.`,
        'wait',
        { duration: 20_000, action: job.pending ? { label: 'Review', run: () => (ui.review = true) } : null },
      );
    } else if (job.pending) {
      const very = job.veryclose ? `, ${job.veryclose} very close` : '';
      toast(`${label} matches for ${job.label} are ready: ${job.clear} clear${very}, ${job.close + job.weak} unsure`, 'info', {
        action: { label: 'Review', run: () => (ui.review = true) },
      });
    } else if (job.fine && !job.none) toast(`Every track checked in ${job.label} already plays on ${label}`);
    else toast(`No ${label} matches found for ${job.label}${job.fine ? ` (${job.fine} already play on ${label})` : ''}`);
  }

  #schedule(ms) {
    this.#timer?.();
    this.#timer = later(() => this.poll(), ms);
  }
}

function read(key) {
  try {
    return localStorage.getItem(key) || null;
  } catch {
    return null;
  }
}

export const jobs = new Jobs();
