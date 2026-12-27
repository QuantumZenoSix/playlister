<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { api } from '../lib/api.js';
  import { toast } from '../lib/toast.svelte.js';
  import { sourceMeta } from '../lib/sources.js';
  import { basename, dirname, fmtCount, fmtTime } from '../lib/util.js';

  let dialog = $state();
  let rows = $state([]);
  let loading = $state(false);
  let saving = $state(false);
  let error = $state('');
  let bulk = $state({ artist: '', album: '' });
  let seq = 0;

  const req = $derived(ui.batch);
  const target = $derived(req?.playlistId ? store.playlistName(req.playlistId) : '');
  const chosen = $derived(rows.filter((r) => r.include && !r.error));
  const fresh = $derived(chosen.filter((r) => !r.existing).length);
  const len = (s) => (Number(s) > 0 ? fmtTime(Number(s)) : '');
  const linkOf = (r) => ['spotify', 'youtube', 'bandcamp', 'soundcloud'].find((k) => r[k]);

  $effect(() => {
    const r = ui.batch;
    if (!r) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => start(r));
  });

  async function start(r) {
    rows = [];
    error = '';
    saving = false;
    loading = false; // (an earlier opening's reading, given up on, doesn't hold this one)
    bulk = { artist: '', album: '' };
    if (!dialog.open) dialog.showModal();
    const id = ++seq;
    let items = r.items;
    if (!items && r.paths) {
      loading = true;
      try {
        items = await api('/inspect/local', { method: 'POST', body: { paths: r.paths } });
      } catch (err) {
        if (id === seq) error = err.message;
      } finally {
        if (id === seq) loading = false;
      }
    }
    if (id !== seq || !items) return;
    rows = items.map((it, i) => ({
      key: i,
      include: !it.error,
      existing: it.existing ?? null,
      error: it.error ?? '',
      title: it.title ?? '',
      artist: it.artist ?? '',
      album: it.album ?? '',
      duration: len(it.duration),
      local: it.local ?? '',
      youtube: it.youtube ?? '',
      bandcamp: it.bandcamp ?? '',
      soundcloud: it.soundcloud ?? '',
      spotify: it.spotify ?? '',
    }));
  }

  const close = () => (ui.batch = null);

  function setAll(on) {
    for (const r of rows) if (!r.error) r.include = on;
  }

  function applyBulk() {
    for (const r of rows) {
      if (!r.include || r.existing || r.error) continue;
      if (bulk.artist.trim()) r.artist = bulk.artist.trim();
      if (bulk.album.trim()) r.album = bulk.album.trim();
    }
  }

  async function save() {
    if (chosen.some((r) => !r.existing && !r.title.trim())) {
      error = 'Every new track needs a title.';
      return;
    }
    saving = true;
    error = '';
    try {
      const items = chosen.map((r) =>
        r.existing
          ? { existingId: r.existing.id }
          : {
              title: r.title,
              artist: r.artist,
              album: r.album,
              duration: r.duration,
              local: r.local,
              youtube: r.youtube,
              bandcamp: r.bandcamp,
              soundcloud: r.soundcloud,
              spotify: r.spotify,
              origin: req.origin,
            },
      );
      const res = await store.createTracks({ items, playlistId: req.playlistId ?? undefined });
      toast(
        target
          ? `Added ${fmtCount(res.added)} ${res.added === 1 ? 'track' : 'tracks'} to “${target}”`
          : `Added ${fmtCount(res.created)} ${res.created === 1 ? 'track' : 'tracks'} to your library`,
      );
      close();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="batch" aria-label={req?.title} onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if req}
    <div class="wrap">
      <header>
        <div>
          <h2>{req.title}</h2>
          <p class="sub">
            {#if target}to <b>{target}</b>{:else}to your library{/if}
            · details are filled in from {req.origin === 'local' ? 'each file’s tags' : sourceMeta(req.origin === 'spotify_link' ? 'spotify' : req.origin).label}. Change anything,
            then Save.
          </p>
        </div>
        <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      {#if rows.length}
        <div class="tools">
          <button class="btn ghost sm" onclick={() => setAll(true)}>Select all</button>
          <button class="btn ghost sm" onclick={() => setAll(false)}>None</button>
          <span class="spacer"></span>
          <input class="input sm" bind:value={bulk.artist} placeholder="Artist for all" aria-label="Artist for all selected" />
          <input class="input sm" bind:value={bulk.album} placeholder="Album for all" aria-label="Album for all selected" />
          <button class="btn ghost sm" disabled={!bulk.artist.trim() && !bulk.album.trim()} onclick={applyBulk}>Apply</button>
        </div>
      {/if}

      <div class="body">
        {#if loading}
          <div class="state"><span class="spinner" aria-hidden="true"></span>Reading tags…</div>
        {/if}
        {#if rows.length}
          <div class="head">
            <span></span><span>Title</span><span>Artist</span><span>Album</span><span>Length</span>
          </div>
          {#each rows as r (r.key)}
            <div class={['row', { off: !r.include, bad: r.error }]}>
              <input type="checkbox" bind:checked={r.include} disabled={Boolean(r.error)} aria-label="Include {r.title}" />
              {#if r.error}
                <span class="msg"><Icon name="alert" />{basename(r.local)}: {r.error}</span>
              {:else if r.existing}
                <span class="existing">
                  <b>{r.existing.title}</b>{#if r.existing.artist}<small>{r.existing.artist}</small>{/if}
                </span>
                <span class="badge" title="This file/link is already a track in your library; that track is added instead">
                  In your library
                </span>
              {:else}
                <input class="input sm" bind:value={r.title} placeholder="Title" aria-label="Title" />
                <input class="input sm" bind:value={r.artist} placeholder="Artist" aria-label="Artist" />
                <input class="input sm" bind:value={r.album} placeholder="Album" aria-label="Album" />
                <input class="input sm len" bind:value={r.duration} placeholder="3:45" aria-label="Length" />
              {/if}
              <span class="from" title={r.local || r[linkOf(r)]}>
                {#if r.local}
                  <Icon name="note" /><b>{basename(r.local)}</b>{#if dirname(r.local)}<i>{dirname(r.local)}</i>{/if}
                {:else if linkOf(r)}
                  <Icon name={sourceMeta(linkOf(r)).icon} /><i>{r[linkOf(r)].replace(/^https?:\/\//, '')}</i>
                {/if}
              </span>
            </div>
          {/each}
        {/if}
        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        <span class="summary">
          {#if chosen.length}
            {fmtCount(chosen.length)} selected{#if fresh !== chosen.length}, {fmtCount(chosen.length - fresh)} already in your library{/if}
          {/if}
        </span>
        <button class="btn ghost" onclick={close}>Cancel</button>
        <button class="btn primary" disabled={saving || loading || !chosen.length} onclick={save}>
          {saving ? 'Saving…' : `Save ${fmtCount(chosen.length)} ${chosen.length === 1 ? 'track' : 'tracks'}`}
        </button>
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .batch {
    width: min(980px, calc(100vw - 24px));
  }
  .wrap {
    display: flex;
    flex-direction: column;
    max-height: calc(var(--room) - 34px);
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 20px 16px 8px 24px;
  }
  h2 {
    margin: 4px 0 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .sub {
    margin: 4px 0 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.5;
  }
  .sub b {
    color: var(--text);
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 6px 24px 10px;
  }
  .spacer {
    flex: 1;
  }
  .input.sm {
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 13px;
  }
  .tools .input.sm {
    width: 170px;
  }
  .body {
    min-height: 120px;
    overflow-y: auto;
    padding: 0 24px 12px;
  }
  .head,
  .row {
    display: grid;
    grid-template-columns: 24px minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr) 64px;
    column-gap: 8px;
    align-items: center;
  }
  .head {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 6px 0;
    background: var(--panel);
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.07em;
    text-transform: uppercase;
  }
  .row {
    row-gap: 4px;
    padding: 8px 0;
    border-top: 1px solid var(--border);
  }
  .row input[type='checkbox'] {
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }
  .row.off > :not(input[type='checkbox']) {
    opacity: 0.45;
  }
  .from {
    grid-column: 2 / -1;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--text-3);
    font-size: 11.5px;
  }
  .from b,
  .from i {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .from b {
    flex: none;
    max-width: 50%;
    color: var(--text-2);
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-weight: 500;
  }
  .from i {
    font-style: normal;
  }
  .existing {
    grid-column: 2 / 4;
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    font-size: 13px;
  }
  .existing small {
    color: var(--text-3);
  }
  .badge {
    grid-column: 4 / -1;
    justify-self: start;
    padding: 3px 9px;
    border-radius: 999px;
    background: rgb(95 211 141 / 0.12);
    color: #7fe0a6;
    font-size: 11.5px;
    font-weight: 600;
  }
  .msg {
    grid-column: 2 / -1;
    display: flex;
    align-items: center;
    gap: 6px;
    color: #ff9aa4;
    font-size: 12.5px;
  }
  .state {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 24px 0;
    color: var(--text-2);
  }
  .spinner {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid rgb(255 255 255 / 0.12);
    border-top-color: var(--accent);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 12px 0 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(255 93 108 / 0.1);
    color: #ff9aa4;
    font-size: 13px;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
  }
  .summary {
    flex: 1;
    color: var(--text-3);
    font-size: 12.5px;
  }
  @media (max-width: 700px) {
    .head {
      display: none;
    }
    .row {
      grid-template-columns: 24px minmax(0, 1fr) minmax(0, 1fr);
    }
    .row .len {
      display: none;
    }
    .row > input.input:nth-of-type(4) {
      grid-column: 2 / -1;
    }
    .tools .input.sm {
      width: calc(50% - 40px);
    }
  }
</style>
