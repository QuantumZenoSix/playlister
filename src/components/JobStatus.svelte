<script>
  import { fly } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import { jobs } from '../lib/jobs.svelte.js';
  import { ui } from '../lib/ui.svelte.js';
  import { sourceMeta } from '../lib/sources.js';
  import { fmtCount, fmtWait, playlistHref } from '../lib/util.js';

  // A finished job's chip can be closed (its matches stay); a running one always shows.
  const job = $derived(jobs.current && (jobs.current.status === 'running' || jobs.current.id !== jobs.hiddenId) ? jobs.current : null);
  const running = $derived(job?.status === 'running');
  const pct = $derived(job?.total ? Math.round((job.done / job.total) * 100) : 100);
  const found = $derived(job ? job.clear + (job.veryclose ?? 0) + job.close + job.weak : 0);
  const meta = $derived(sourceMeta(job?.source ?? 'youtube'));
</script>

{#if job}
  <div class={['job', { done: !running }]} transition:fly={{ y: 16, duration: 200 }} role="status" style:--c={meta.color}>
    <span class="ico"><Icon name={meta.icon} /></span>
    <div class="text">
      <div class="title">
        {#if running}
          Searching {meta.label} for
        {:else}
          {meta.label} matches to review for
        {/if}
        {#if job.playlistId}<a href={playlistHref(job.playlistId)}>{job.label}</a>{:else}{job.label}{/if}
      </div>
      <div class={['meta', { waiting: job.waiting }]}>
        {#if running && job.waiting}
          <span title="{job.waiting.service} answered “too many requests”: the search waits, then carries on by itself ({fmtCount(
              job.done,
            )} / {fmtCount(job.total)} so far)"
            >{job.waiting.service} asked to slow down · resumes in {fmtWait(job.waiting.seconds)}</span
          >
        {:else if running}
          {fmtCount(job.done)} / {fmtCount(job.total)} searched · {fmtCount(found)} found{job.copies
            ? ` · ${fmtCount(job.copies)} from other copies in your library`
            : ''}{job.reused ? ` · ${fmtCount(job.reused)} from earlier searches` : ''}
        {:else}
          {fmtCount(job.clear)} clear{job.veryclose ? ` · ${fmtCount(job.veryclose)} very close` : ''} · {fmtCount(job.close + job.weak)} unsure{job.linked
            ? ` · ${fmtCount(job.linked)} linked`
            : ''}{#if job.unsearched}{' · '}<span
              class="skipped"
              title="{job.blocked?.service ?? meta.label} asked Playlister to wait{job.blocked
                ? ` ${fmtWait(job.blocked.seconds)}`
                : ''} before searching again. Auto-link again after that to search these."
              >{fmtCount(job.unsearched)} not searched yet</span
            >{/if}
        {/if}
      </div>
      {#if running}<div class="bar"><i style:width="{pct}%"></i></div>{/if}
    </div>
    {#if found || job.pending}
      <button class="btn ghost sm" onclick={() => (ui.review = true)}>Review</button>
    {/if}
    {#if running}
      <button class="btn ghost sm" onclick={() => jobs.cancel()}>Stop</button>
    {:else}
      <button
        class="icon-btn xs"
        aria-label="Close (the matches stay)"
        title="Close: the matches stay (playlist ⋯ → Review … matches, or Auto-link again). Discard them in the review window."
        onclick={() => jobs.hide()}
      >
        <Icon name="x" />
      </button>
    {/if}
  </div>
{/if}

<style>
  .job {
    position: fixed;
    left: calc(var(--sidebar-w) + 20px);
    bottom: 20px;
    z-index: 44;
    display: flex;
    align-items: center;
    gap: 10px;
    width: min(440px, calc(100vw - var(--sidebar-w) - 40px));
    padding: 10px 10px 10px 12px;
    border-radius: 14px;
    border: 1px solid var(--border-2);
    background: #17171c;
    box-shadow: 0 24px 60px -12px rgb(0 0 0 / 0.75);
    transition: bottom 0.3s;
  }
  :global(.has-player) ~ .job {
    bottom: calc(var(--player-h) + 16px);
  }
  .ico {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: color-mix(in srgb, var(--c) 14%, transparent);
    color: var(--c);
    font-size: 16px;
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .title {
    overflow: hidden;
    font-size: 13px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title a {
    color: var(--accent-2);
  }
  .meta {
    margin-top: 2px;
    overflow: hidden;
    color: var(--text-3);
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta.waiting,
  .skipped {
    color: var(--warn);
  }
  .bar {
    height: 3px;
    margin-top: 8px;
    overflow: hidden;
    border-radius: 2px;
    background: rgb(255 255 255 / 0.08);
  }
  .bar i {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--c);
    transition: width 0.4s;
  }
  @media (max-width: 760px) {
    .job,
    :global(.has-player) ~ .job {
      top: calc(var(--topbar-h) + 4px);
      right: 12px;
      left: 12px;
      bottom: auto;
      width: auto;
    }
  }
</style>
