<script>
  import { fly } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import { jobs } from '../lib/jobs.svelte.js';
  import { fmtCount, playlistHref } from '../lib/util.js';

  const job = $derived(jobs.current);
  const running = $derived(job?.status === 'running');
  const pct = $derived(job?.total ? Math.round((job.done / job.total) * 100) : 100);
  const progress = $derived(
    job
      ? [
          `${fmtCount(job.done)} / ${fmtCount(job.total)} checked`,
          `${fmtCount(job.found)} found`,
          job.missed && `${fmtCount(job.missed)} no good match`,
        ]
          .filter(Boolean)
          .join(' · ')
      : '',
  );

  // Finished jobs tidy themselves away after a while.
  $effect(() => {
    if (!job || running) return;
    const t = setTimeout(() => jobs.dismiss(), 12_000);
    return () => clearTimeout(t);
  });
</script>

{#if job}
  <div class={['job', { done: !running }]} transition:fly={{ y: 16, duration: 200 }} role="status">
    <span class="ico"><Icon name="youtube" /></span>
    <div class="text">
      <div class="title">
        {#if running}
          Finding YouTube links for {#if job.playlistId}<a href={playlistHref(job.playlistId)}>{job.label}</a>{:else}{job.label}{/if}
        {:else if job.status === 'error'}
          YouTube lookup stopped
        {:else}
          YouTube links {job.status === 'cancelled' ? 'stopped' : 'done'} for
          {#if job.playlistId}<a href={playlistHref(job.playlistId)}>{job.label}</a>{:else}{job.label}{/if}
        {/if}
      </div>
      <div class="meta">
        {#if job.status === 'error'}
          {job.error}
        {:else}
          {progress}
        {/if}
      </div>
      <div class="bar"><i style:width="{pct}%"></i></div>
    </div>
    {#if running}
      <button class="btn ghost sm" onclick={() => jobs.cancel()}>Stop</button>
    {:else}
      <button class="icon-btn xs" aria-label="Dismiss" onclick={() => jobs.dismiss()}><Icon name="x" /></button>
    {/if}
  </div>
{/if}

<style>
  .job {
    position: fixed;
    right: 20px;
    bottom: 20px;
    z-index: 55;
    display: flex;
    align-items: center;
    gap: 12px;
    width: min(400px, calc(100vw - 24px));
    padding: 12px 12px 12px 14px;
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
    background: rgb(255 78 69 / 0.12);
    color: #ff4e45;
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
    background: #ff4e45;
    transition: width 0.4s;
  }
  .done .bar i {
    background: #5fd38d;
  }
  /* Toasts own the bottom edge on narrow screens; sit under the top bar instead. */
  @media (max-width: 760px) {
    .job,
    :global(.has-player) ~ .job {
      top: calc(var(--topbar-h) + 4px);
      right: 12px;
      bottom: auto;
    }
  }
</style>
