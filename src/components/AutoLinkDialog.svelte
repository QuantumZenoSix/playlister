<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { api } from '../lib/api.js';
  import { toast } from '../lib/toast.svelte.js';
  import { basename, dirname, fmtCount } from '../lib/util.js';

  let dialog = $state();
  let result = $state.raw(null);
  let off = $state({}); // ids the user unticked
  let loading = $state(false);
  let saving = $state(false);
  let error = $state('');
  let seq = 0;

  const req = $derived(ui.autoLink);
  const links = $derived(result?.links ?? []);
  const chosen = $derived(links.filter((l) => !off[l.id]));

  $effect(() => {
    const r = ui.autoLink;
    if (!r) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => start(r));
  });

  async function start(r) {
    result = null;
    off = {};
    error = '';
    saving = false;
    loading = true;
    if (!dialog.open) dialog.showModal();
    const id = ++seq;
    try {
      const data = await api('/auto-link/preview', { method: 'POST', body: r.trackIds ? { trackIds: r.trackIds } : {} });
      if (id === seq) result = data;
    } catch (err) {
      if (id === seq) error = err.message;
    } finally {
      if (id === seq) loading = false;
    }
  }

  const close = () => (ui.autoLink = null);

  function setAll(on) {
    off = on ? {} : Object.fromEntries(links.map((l) => [l.id, true]));
  }

  async function apply() {
    saving = true;
    error = '';
    try {
      const { linked } = await store.autoLinkApply(chosen.map(({ id, local }) => ({ id, local })));
      toast(`Linked ${fmtCount(linked)} ${linked === 1 ? 'track' : 'tracks'} to local files`);
      close();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class="autolink"
  aria-label="Auto-link local files"
  onclose={close}
  onclick={(e) => e.target === dialog && close()}
>
  {#if req}
    <div class="wrap">
      <header>
        <div>
          <h2>Auto-link local files</h2>
          <p class="sub">in {req.title === 'your library' ? 'your library' : `“${req.title}”`}</p>
        </div>
        <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        {#if loading}
          <div class="state">
            <span class="spinner" aria-hidden="true"></span>
            <p><b>Matching tracks against your music folder…</b></p>
            <p>The first scan of a big or network folder can take a minute.</p>
          </div>
        {:else if error}
          <p class="error" role="alert"><Icon name="alert" />{error}</p>
        {:else if result}
          <p class="intro">
            Checked {fmtCount(result.checked)}
            {result.checked === 1 ? 'track' : 'tracks'} without a working local file against {fmtCount(result.files)} audio files.
            A match needs the title in the file name and the artist or album in its folder (or name), and no other file can fit
            as well.
          </p>
          <div class="counts">
            <span class="count good"><b>{fmtCount(links.length)}</b> clear {links.length === 1 ? 'match' : 'matches'}</span>
            <span class="count" title="More than one file could fit, or the folder doesn’t mention the artist/album">
              <b>{fmtCount(result.unsure)}</b> unsure
            </span>
            <span class="count" title="No file name contains the title"><b>{fmtCount(result.none)}</b> no matching file</span>
          </div>

          {#if links.length}
            <div class="tools">
              <button class="btn ghost sm" onclick={() => setAll(true)}>Select all</button>
              <button class="btn ghost sm" onclick={() => setAll(false)}>Select none</button>
              <span class="picked">{fmtCount(chosen.length)} selected</span>
            </div>
            <ul class="matches">
              {#each links as l (l.id)}
                <li>
                  <label class={['match', { skip: off[l.id] }]}>
                    <input type="checkbox" checked={!off[l.id]} onchange={(e) => (off[l.id] = !e.currentTarget.checked)} />
                    <span class="track">
                      <b>{l.title}</b>
                      <small>{[l.artist, l.album].filter(Boolean).join(' · ')}</small>
                    </span>
                    <span class="arrow"><Icon name="chevron" /></span>
                    <span class="file" title={l.local}>
                      <b>{basename(l.local)}</b>
                      <small>{dirname(l.local) || '(top folder)'}</small>
                    </span>
                  </label>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="intro">No clear matches this time.</p>
          {/if}
          {#if result.unsure || result.none}
            <p class="hint">
              Link the rest one at a time: filter the list by <b>No Local</b> and click a track’s faded drive icon. The
              picker opens in the best-matching folder with likely files on top.
            </p>
          {/if}
        {/if}
      </div>

      <footer>
        <button class="btn ghost" onclick={close}>{links.length ? 'Cancel' : 'Close'}</button>
        {#if links.length}
          <button class="btn primary" disabled={saving || !chosen.length} onclick={apply}>
            Link {fmtCount(chosen.length)} {chosen.length === 1 ? 'track' : 'tracks'}
          </button>
        {/if}
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .autolink {
    width: min(760px, calc(100vw - 24px));
  }
  .wrap {
    display: flex;
    flex-direction: column;
    max-height: calc(100dvh - 34px);
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    padding: 20px 16px 6px 24px;
  }
  h2 {
    margin: 4px 0 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .sub {
    margin: 3px 0 0;
    color: var(--text-2);
    font-size: 13px;
  }
  .body {
    min-height: 0;
    overflow-y: auto;
    padding: 6px 24px 16px;
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 16px 24px 20px;
    border-top: 1px solid var(--border);
  }

  .state {
    display: grid;
    justify-items: center;
    padding: 40px 0 28px;
    color: var(--text-2);
    text-align: center;
  }
  .state p {
    margin: 4px 0 0;
  }
  .state b {
    color: var(--text);
  }
  .spinner {
    width: 30px;
    height: 30px;
    margin-bottom: 14px;
    border-radius: 50%;
    border: 3px solid rgb(255 255 255 / 0.1);
    border-top-color: var(--accent);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .intro,
  .hint {
    margin: 8px 0 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.6;
  }
  .hint {
    margin-top: 14px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .hint b {
    color: var(--text-2);
  }
  .counts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 14px 0 4px;
  }
  .count {
    padding: 5px 12px;
    border-radius: 999px;
    border: 1px solid var(--border-2);
    color: var(--text-2);
    font-size: 12.5px;
  }
  .count b {
    color: var(--text);
  }
  .count.good {
    border-color: rgb(95 211 141 / 0.35);
    background: rgb(95 211 141 / 0.1);
  }

  .tools {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 16px 0 8px;
  }
  .picked {
    margin-left: auto;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .matches {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--border);
    border-radius: 12px;
  }
  .matches li + li {
    border-top: 1px solid var(--border);
  }
  .match {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1.2fr);
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    cursor: pointer;
    content-visibility: auto;
    contain-intrinsic-size: auto 50px;
  }
  .match:hover {
    background: var(--hover);
  }
  .match.skip {
    opacity: 0.45;
  }
  .match input {
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }
  .track,
  .file {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .track b,
  .file b,
  .track small,
  .file small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .track b,
  .file b {
    font-size: 13px;
    font-weight: 500;
  }
  .track small,
  .file small {
    color: var(--text-3);
    font-size: 12px;
  }
  .file b {
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 12px;
  }
  .arrow {
    color: var(--text-3);
  }

  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(255 93 108 / 0.1);
    color: #ff9aa4;
    font-size: 13px;
  }

  @media (max-width: 600px) {
    header {
      padding: 16px 10px 6px 16px;
    }
    .body {
      padding: 6px 16px 12px;
    }
    .match {
      grid-template-columns: auto minmax(0, 1fr);
    }
    .arrow {
      display: none;
    }
    .file {
      grid-column: 2;
    }
  }
</style>
