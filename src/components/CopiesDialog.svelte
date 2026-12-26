<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import TrackArt from './TrackArt.svelte';
  import Cover from './Cover.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { copies, gb } from '../lib/copies.svelte.js';
  import { openSettings } from '../lib/actions.js';
  import { fmtCount, fmtLeft } from '../lib/util.js';

  /**
   * Copies of local files on this computer (a music folder on a network share): the file being
   * copied now and its progress, and the ones up next, in the order they'll be copied.
   */
  let dialog = $state();
  $effect(() => {
    if (!ui.copies) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => !dialog.open && dialog.showModal());
    return copies.watch(); // (lists what's next while open, and follows it closely)
  });
  const close = () => (ui.copies = false);

  const v = $derived(copies.view);
  /** The track that uses each file (the first, when several do). */
  const byFile = $derived.by(() => {
    const out = new Map();
    for (const t of store.tracks) if (t.local && !out.has(t.local)) out.set(t.local, t);
    return out;
  });
  const fileName = (key) => String(key).split(/[\\/]/).pop();
  // Why a file comes before the rest (the rest go in library order).
  const WHY = {
    playing: { label: 'Playing', title: 'You’re playing this track' },
    'coming-up': { label: 'Coming up', title: 'Coming up in the player' },
    playlist: { label: 'Playlist you opened', title: 'In a playlist you opened' },
    changed: { label: 'Changed', title: 'The file on the share changed since it was copied' },
    interrupted: { label: 'Interrupted', title: 'It was being copied when copying paused, or a track played from the share: it starts again first' },
  };
  const nowPct = $derived(v?.current?.size ? Math.min(100, Math.round((v.current.done / v.current.size) * 100)) : 0);
  const allPct = $derived(v?.files ? Math.round((v.bytes ? v.bytesCopied / v.bytes : v.copied / v.files) * 100) : 0);
  const playing = $derived((v?.fromShare ?? []).map((k) => byFile.get(k)?.title || fileName(k)));
  const more = $derived(v ? v.queued - (v.next?.length ?? 0) : 0);

  function settings() {
    close();
    openSettings();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="copying" aria-label="Copying to this computer" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.copies && v}
    <header>
      <div>
        <h2><Icon name={v.status === 'done' ? 'check' : 'download'} />Copying to this computer</h2>
        <p class="sub">
          {#if v.remote}Your music folder is on a network share{v.source ? ` (${v.source})` : ''}: each file is copied here once, so it starts
            instantly and plays without the share.{:else}Each file your tracks use is copied here once (Settings → Local music folder).{/if}
        </p>
      </div>
      <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
    </header>

    <div class="body">
      <!-- Overall -->
      <div class="overall">
        <div class="nums">
          <b>{fmtCount(v.copied)} of {fmtCount(v.files)} files</b>
          {#if v.sizesKnown}<span>{gb(v.bytesCopied)} of {gb(v.bytes)}</span>{/if}
          {#if v.status === 'copying' && v.speed}<span>{gb(v.speed)}/s{v.eta ? ` · about ${fmtLeft(v.eta)} left` : ''}</span>{/if}
        </div>
        <div class="bar"><i style:width="{allPct}%"></i></div>
      </div>

      <!-- Why it isn't copying right now, if it isn't -->
      {#if v.status === 'done'}
        <p class="state ok"><Icon name="check" />All {fmtCount(v.files)} files are on this computer.</p>
      {:else if v.status === 'paused'}
        <p class="state"><Icon name="pause" />Paused. The files below are copied when you resume.</p>
      {:else if v.status === 'full'}
        <p class="state warn"><Icon name="alert" />Stopped: not enough room left on this computer{v.free != null ? ` (${gb(v.free)} free)` : ''}.</p>
      {:else if v.other}
        <p class="state"><Icon name="clock" />Another Playlister is copying into this data folder: this one waits until it’s done.</p>
      {:else if playing.length}
        <p class="state"><Icon name="wave" />Copying waits while <b>{playing.join(', ')}</b> plays from the share (playback comes first).</p>
      {:else if v.browsing}
        <p class="state"><Icon name="folder" />Copying steps aside while you browse your music folder or choose a file in it, so the share answers you first. It carries on a few seconds after.</p>
      {:else if v.scanning}
        <p class="state"><Icon name="clock" />Copying waits while the music folder is being scanned.</p>
      {/if}
      {#if v.error}<p class="state warn"><Icon name="alert" />{v.error}</p>{/if}

      {#if v.status !== 'done'}
        <!-- Now -->
        <h3>Copying now</h3>
        {#if v.current}
          {const t = $derived(byFile.get(v.current.key))}
          <div class="now">
            {@render art(t, 48)}
            <div class="what">
              <div class="title">{t?.title || fileName(v.current.key)}{@render why(v.current.why)}</div>
              {#if t}<div class="by">{[t.artist, t.album].filter(Boolean).join(' · ')}</div>{/if}
              <div class="file" title={v.current.key}>{v.current.key}</div>
              <div class="bar small"><i style:width="{nowPct}%"></i></div>
              <div class="fine">{gb(v.current.done)} of {gb(v.current.size)} · {nowPct}%</div>
            </div>
          </div>
        {:else}
          <p class="none">{v.status === 'copying' || v.status === 'idle' ? 'Starting the next file…' : 'Nothing right now.'}</p>
        {/if}

        <!-- Next -->
        <h3>Up next{v.queued ? ` · ${fmtCount(v.queued)} ${v.queued === 1 ? 'file' : 'files'}` : ''}</h3>
        {#if v.next?.length}
          <ol class="next">
            {#each v.next as n (n.key)}
              {const t = $derived(byFile.get(n.key))}
              <li>
                {@render art(t, 36)}
                <div class="what">
                  <div class="title">{t?.title || fileName(n.key)}{@render why(n.why)}</div>
                  <div class="file" title={n.key}>{#if t?.artist}<span class="artist">{t.artist}</span>{' · '}{/if}{t ? fileName(n.key) : n.key}</div>
                </div>
                <span class="size">{n.size != null ? gb(n.size) : ''}</span>
              </li>
            {/each}
          </ol>
          {#if more > 0}<p class="none">and {fmtCount(more)} more, in library order (what you play or open moves to the front)</p>{/if}
        {:else if v.next}
          <p class="none">Nothing waiting.</p>
        {:else}
          <p class="none">…</p>
        {/if}
      {/if}
    </div>

    <footer>
      {#if v.status !== 'done' && v.status !== 'off'}
        <button class="btn ghost sm" onclick={() => copies.set({ paused: v.status !== 'paused' })}>
          <Icon name={v.status === 'paused' ? 'play' : 'pause'} />{v.status === 'paused' ? 'Resume' : 'Pause'}
        </button>
      {/if}
      <span class="grow"></span>
      <button class="btn ghost sm" onclick={settings}>Settings…</button>
      <button class="btn primary sm" onclick={close}>Done</button>
    </footer>
  {/if}
</dialog>

{#snippet art(t, size)}
  {#if t}<TrackArt track={t} {size} />{:else}<Cover name="?" size="sm" />{/if}
{/snippet}

{#snippet why(key)}
  {#if WHY[key]}<span class={['why', key]} title={WHY[key].title}>{WHY[key].label}</span>{/if}
{/snippet}

<style>
  .copying {
    width: min(620px, calc(100vw - 24px));
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 20px 16px 6px 24px;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  h2 :global(svg) {
    color: var(--accent-2);
  }
  .sub {
    margin: 6px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .body {
    max-height: calc(var(--room) - 210px);
    overflow-y: auto;
    padding: 8px 24px 8px;
  }
  .overall {
    display: grid;
    gap: 8px;
    padding: 12px 14px;
    border-radius: 12px;
    background: var(--panel-2);
  }
  .nums {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .nums b {
    color: var(--text);
    font-weight: 600;
  }
  .bar {
    height: 6px;
    overflow: hidden;
    border-radius: 3px;
    background: rgb(255 255 255 / 0.08);
  }
  .bar i {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--accent);
    transition: width 0.6s ease;
  }
  .bar.small {
    height: 4px;
    margin-top: 8px;
  }
  .state {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 12px 0 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.5;
  }
  .state :global(svg) {
    flex: none;
    margin-top: 3px;
    color: var(--text-3);
  }
  .state.ok :global(svg) {
    color: #7fe0a6;
  }
  .state.warn,
  .state.warn :global(svg) {
    color: var(--warn);
  }
  .state b {
    color: var(--text);
    font-weight: 600;
  }
  h3 {
    margin: 18px 0 8px;
    color: var(--text-3);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  .now,
  .next li {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .now {
    align-items: flex-start;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: 12px;
  }
  .what {
    flex: 1;
    min-width: 0;
  }
  .title {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .by {
    overflow: hidden;
    color: var(--text-2);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .file {
    overflow: hidden;
    color: var(--text-3);
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 11.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .file .artist {
    color: var(--text-2);
    font-family: 'Inter Variable', 'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    font-size: 12px;
  }
  .fine {
    margin-top: 5px;
    color: var(--text-3);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }
  .next {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .next .title {
    font-size: 13.5px;
  }
  .size {
    flex: none;
    color: var(--text-3);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }
  .why {
    flex: none;
    padding: 1px 7px;
    border-radius: 99px;
    background: var(--panel-2);
    box-shadow: inset 0 0 0 1px var(--border-2);
    color: var(--text-2);
    font-size: 10.5px;
    font-weight: 600;
  }
  .why.playing {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    box-shadow: none;
    color: var(--text);
  }
  .none {
    margin: 10px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
  }
  footer .btn :global(svg) {
    margin-right: 6px;
  }
  .grow {
    flex: 1;
  }
  @media (max-width: 560px) {
    header {
      padding: 16px 10px 4px 16px;
    }
    .body {
      padding: 6px 16px 8px;
    }
    footer {
      padding: 12px 16px 16px;
    }
  }
</style>
