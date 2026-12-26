import { api } from './api.js';
import { store } from './store.svelte.js';
import { toast } from './toast.svelte.js';
import { later } from './later.js';
import { fmtCount, playlistHref } from './util.js';

/**
 * Checking a playlist's links when you ask (⋯ → Check links; see server/health.js): one at a time,
 * gently, those not checked in the last day (a week, for one that stopped working with no
 * replacement yet). The playlist's header shows how it goes; links that stopped working, and what
 * replaced them, are listed on Home. Replacements reach the page through the changes feed.
 */
class LinkCheck {
  progress = $state.raw(null); // the server's job: { id, playlistId, label, links, total, done, ok, broken, blocked, replaced, recent, unknown, status, waiting }
  #timer = null; // cancel() for the next poll (see later.js)

  async start(playlistId) {
    const { job } = await api('/links/check', { method: 'POST', body: { playlistId } });
    this.#update(job);
    return job;
  }

  async cancel() {
    const { job } = await api('/links/check/cancel', { method: 'POST' });
    this.#update(job);
  }

  async #poll() {
    try {
      const { job } = await api('/links/check', { background: true });
      this.#update(job);
    } catch {
      this.#schedule(4000);
    }
  }

  #update(job) {
    const was = this.progress;
    this.progress = job;
    if (!job) return;
    if (job.status === 'running') {
      this.#schedule(job.waiting ? 10_000 : 1500);
      store.followChanges(1500);
      return;
    }
    store.followChanges(0); // (the last replacements)
    // Done while you're looking elsewhere: say how it went.
    if (was?.id === job.id && was.status === 'running' && job.status === 'done' && store.currentList?.id !== job.playlistId) {
      toast(['Checked the links in ', { text: job.label, href: playlistHref(job.playlistId) }, `: ${summary(job)}${job.broken ? '. Home lists them' : ''}`], job.broken ? 'error' : 'info', {
        duration: 10_000,
      });
    }
  }

  #schedule(ms) {
    this.#timer?.();
    this.#timer = later(() => this.#poll(), ms);
  }
}

/** How a finished check went, in a few words: "3 stopped working (2 replaced, 1 with no replacement yet); the rest play". */
export function summary(j) {
  if (j.done - j.recent <= 0) return 'every one was checked in the last day, so not again yet';
  const parts = [];
  if (j.broken) {
    const rest = j.broken - j.replaced;
    const how = [j.replaced && `${fmtCount(j.replaced)} replaced`, rest && `${fmtCount(rest)} with no replacement yet`].filter(Boolean).join(', ');
    parts.push(`${fmtCount(j.broken)} stopped working (${how})`);
  }
  if (j.blocked) parts.push(`${fmtCount(j.blocked)} already known not to play here`);
  if (j.unknown) parts.push(`${fmtCount(j.unknown)} couldn’t be checked (no answer: they’re tried again later)`);
  if (!parts.length) return 'they all play';
  if (j.ok) parts.push('the rest play');
  return parts.join('; ');
}

export const linkCheck = new LinkCheck();
