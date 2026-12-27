<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { api } from '../lib/api.js';
  import { toast } from '../lib/toast.svelte.js';
  import { basename, dirname, fmtCount } from '../lib/util.js';
  import { createTicker, isSelectAll, onControl } from '../lib/ticker.js';

  const tickers = { clear: createTicker(), unsure: createTicker() };

  let dialog = $state();
  let result = $state.raw(null);
  let tab = $state('clear');
  let off = $state({}); // clear matches the user unticked
  let unsure = $state([]); // [{ id, title, …, kind, candidates, on, local }]
  let clearDone = $state(0); // how many clear matches were linked
  let loading = $state(false);
  let saving = $state(false);
  let error = $state('');
  let seq = 0;

  const req = $derived(ui.autoLink);
  const links = $derived(result?.links ?? []);
  const chosen = $derived(clearDone ? [] : links.filter((l) => !off[l.id]));
  const unsureChosen = $derived(unsure.filter((u) => u.on));
  const closeCount = $derived(unsure.filter((u) => u.kind === 'close').length);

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
    unsure = [];
    clearDone = 0;
    error = '';
    saving = false;
    loading = true;
    if (!dialog.open) dialog.showModal();
    const id = ++seq;
    try {
      const data = await api('/auto-link/preview', { method: 'POST', body: r.trackIds ? { trackIds: r.trackIds } : {} });
      if (id !== seq) return;
      result = data;
      tickers.clear.reset();
      tickers.unsure.reset();
      // Folder matches start ticked with their likeliest file; title-only matches start unticked.
      unsure = data.unsure.map((u) => ({ ...u, on: u.kind === 'close', local: u.candidates[0]?.local ?? '' }));
      tab = data.links.length || !data.unsure.length ? 'clear' : 'unsure';
    } catch (err) {
      if (id === seq) error = err.message;
    } finally {
      if (id === seq) loading = false;
    }
  }

  const close = () => (ui.autoLink = null);

  /** true (all) | false (none) | 'invert' */
  function setAll(on) {
    if (on === 'invert') off = Object.fromEntries(links.filter((l) => !off[l.id]).map((l) => [l.id, true]));
    else off = on ? {} : Object.fromEntries(links.map((l) => [l.id, true]));
  }

  /** 'all' | 'none' | 'invert' | 'close' (folder matches only) */
  function setUnsure(which) {
    for (const u of unsure) u.on = which === 'invert' ? !u.on : which === 'all' || (which === 'close' && u.kind === 'close');
  }

  /** Click a row to tick it; Shift-click ticks (or unticks) everything since the last click. */
  const tickClear = (i, on, e) => tickers.clear.set(links, i, on, e, (l, v) => (off = { ...off, [l.id]: !v }));
  const tickUnsure = (i, on, e) => tickers.unsure.set(unsure, i, on, e, (u, v) => (u.on = v));

  function onkeydown(e) {
    if (!isSelectAll(e) || !result) return;
    e.preventDefault();
    if (tab === 'clear') setAll(true);
    else setUnsure('all');
  }

  async function link(list) {
    const { linked } = await store.autoLinkApply(list.map(({ id, local }) => ({ id, local })));
    toast(`Linked ${fmtCount(linked)} ${linked === 1 ? 'track' : 'tracks'} to local files`);
    return linked;
  }

  async function applyClear() {
    saving = true;
    error = '';
    try {
      clearDone = await link(chosen);
      if (unsure.length) tab = 'unsure';
      else close();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }

  async function applyUnsure() {
    saving = true;
    error = '';
    try {
      const n = await link(unsureChosen);
      if (!clearDone && chosen.length) {
        // (The clear matches aren't linked yet: back to them, rather than drop them.)
        unsure = unsure.filter((u) => !u.on);
        tab = 'clear';
        toast(`Linked ${fmtCount(n)} ${n === 1 ? 'track' : 'tracks'}: the clear matches are next`);
      } else close();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }

  const why = (by) => (by.length ? by.join(', ') : 'title only');
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class="autolink"
  aria-label="Auto-link local files"
  onclose={close}
  {onkeydown}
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

      {#if result && !loading && !error}
        <div class="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'clear'} class={['tab', { on: tab === 'clear' }]} onclick={() => (tab = 'clear')}>
            {#if clearDone}<Icon name="check" />{/if}Clear matches <b>{fmtCount(links.length)}</b>
          </button>
          <button role="tab" aria-selected={tab === 'unsure'} class={['tab', { on: tab === 'unsure' }]} onclick={() => (tab = 'unsure')}>
            Unsure <b>{fmtCount(unsure.length)}</b>
          </button>
          <span class="none" title="No file name contains the title">{fmtCount(result.none)} with no matching file</span>
        </div>
      {/if}

      <div class="body">
        {#if loading}
          <div class="state">
            <span class="spinner" aria-hidden="true"></span>
            <p><b>Matching tracks against your local music folder…</b></p>
            <p>The first scan of a big or network folder can take a minute.</p>
          </div>
        {:else if error && !result}
          <p class="error" role="alert"><Icon name="alert" />{error}</p>
        {:else if result && tab === 'clear'}
          <p class="intro">
            Checked {fmtCount(result.checked)}
            {result.checked === 1 ? 'track' : 'tracks'} without a working local file against {fmtCount(result.files)} audio files.
            A clear match has the title in the file name (ideally at the end) and the artist or album in its folder or name, and
            no other file fits as well.
          </p>
          {#if clearDone}
            <p class="done"><Icon name="check" />Linked {fmtCount(clearDone)} {clearDone === 1 ? 'track' : 'tracks'}.</p>
          {:else if links.length}
            <div class="tools">
              <button class="btn ghost sm" onclick={() => setAll(true)}>Select all</button>
              <button class="btn ghost sm" onclick={() => setAll(false)}>Select none</button>
              <button class="btn ghost sm" onclick={() => setAll('invert')}>Invert</button>
              <span class="picked">{fmtCount(chosen.length)} of {fmtCount(links.length)} selected</span>
              <span class="how" title="Click a row to tick or untick it; Shift-click to do the same to every row since the last one you clicked; Ctrl/⌘+A ticks all">Shift-click: a range</span>
            </div>
            <ul class="matches">
              {#each links as l, i (l.id)}
                <li>
                  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
                  <div
                    class={['match', { skip: off[l.id] }]}
                    onclick={(e) => !onControl(e) && tickClear(i, Boolean(off[l.id]), e)}
                    onmousedown={(e) => e.shiftKey && e.preventDefault()}
                  >
                    <input type="checkbox" checked={!off[l.id]} onclick={(e) => tickClear(i, e.currentTarget.checked, e)} aria-label="Link {l.title}" />
                    <span class="track">
                      <b>{l.title}</b>
                      <small>{[l.artist, l.album].filter(Boolean).join(' · ')}</small>
                    </span>
                    <span class="arrow"><Icon name="chevron" /></span>
                    <span class="file" title="{l.local}&#10;Matched on: {why(l.by)}">
                      <b>{basename(l.local)}</b>
                      <small>{dirname(l.local) || '(top folder)'}</small>
                    </span>
                    {#if l.copied}<span class="kind close here" title="Already copied to this computer: it plays straight away">On this computer</span>{/if}
                  </div>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="intro">No clear matches this time{unsure.length ? '; have a look at the unsure ones.' : '.'}</p>
          {/if}
        {:else if result && tab === 'unsure'}
          <p class="intro">
            These have more than one file that could fit, or only the title matches. The likeliest file is picked for each;
            choose another from its list, or untick a track to skip it. <b>Folder match</b> ones (a file in the artist’s or
            album’s folder) start ticked; <b>title only</b> ones don’t.
          </p>
          {#if unsure.length}
            <div class="tools">
              <button class="btn ghost sm" onclick={() => setUnsure('all')}>Select all</button>
              <button class="btn ghost sm" onclick={() => setUnsure('none')}>Select none</button>
              <button class="btn ghost sm" onclick={() => setUnsure('invert')}>Invert</button>
              <button class="btn ghost sm" onclick={() => setUnsure('close')}>Only folder matches ({fmtCount(closeCount)})</button>
              <span class="picked">{fmtCount(unsureChosen.length)} of {fmtCount(unsure.length)} selected</span>
              <span class="how" title="Click a row to tick or untick it; Shift-click to do the same to every row since the last one you clicked; Ctrl/⌘+A ticks all">Shift-click: a range</span>
            </div>
            <ul class="matches">
              {#each unsure as u, i (u.id)}
                <li>
                  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
                  <div
                    class={['match', 'unsure', { skip: !u.on }]}
                    onclick={(e) => !onControl(e) && tickUnsure(i, !u.on, e)}
                    onmousedown={(e) => e.shiftKey && e.preventDefault()}
                  >
                    <input type="checkbox" checked={u.on} onclick={(e) => tickUnsure(i, e.currentTarget.checked, e)} aria-label="Link {u.title}" />
                    <span class="track">
                      <b>{u.title}</b>
                      <small>{[u.artist, u.album].filter(Boolean).join(' · ')}</small>
                      <span class={['kind', u.kind]}>{u.kind === 'close' ? 'Folder match' : 'Title only'}</span>
                    </span>
                    <span class="arrow"><Icon name="chevron" /></span>
                    <select class="input pick" bind:value={u.local} onchange={() => (u.on = true)} aria-label="File for {u.title}">
                      {#each u.candidates as c (c.local)}
                        <option value={c.local}>{basename(c.local)} · {dirname(c.local) || 'top folder'} ({why(c.by)})</option>
                      {/each}
                    </select>
                  </div>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="intro">Nothing unsure: every track either matched clearly or has no matching file.</p>
          {/if}
        {/if}
        {#if result && result.none && !loading}
          <p class="hint">
            Tracks with no matching file (and any you skip) can be linked one at a time: filter by <b>No Local</b> and click a
            track’s faded drive icon. The picker opens in the best-matching folder with likely files on top.
          </p>
        {/if}
        {#if error && result}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        <button class="btn ghost" onclick={close}>{clearDone || !(links.length || unsure.length) ? 'Close' : 'Cancel'}</button>
        {#if tab === 'clear' && chosen.length}
          <button class="btn primary" disabled={saving} onclick={applyClear}>
            Link {fmtCount(chosen.length)} {chosen.length === 1 ? 'track' : 'tracks'}{unsure.length ? ', then review unsure' : ''}
          </button>
        {:else if tab === 'unsure' && unsure.length}
          <button class="btn primary" disabled={saving || !unsureChosen.length} onclick={applyUnsure}>
            Link {fmtCount(unsureChosen.length)} unsure {unsureChosen.length === 1 ? 'track' : 'tracks'}
          </button>
        {/if}
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .autolink {
    width: min(860px, calc(100vw - 24px));
  }
  .tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 6px 24px 0;
    border-bottom: 1px solid var(--border);
  }
  .tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 9px 12px;
    margin-bottom: -1px;
    border-bottom: 2px solid transparent;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 600;
  }
  .tab b {
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--panel-2);
    color: var(--text-2);
    font-size: 11.5px;
  }
  .tab.on {
    border-bottom-color: var(--accent);
    color: var(--text);
  }
  .tab :global(svg) {
    color: #5fd38d;
  }
  .tabs .none {
    margin-left: auto;
    color: var(--text-3);
    font-size: 12px;
  }
  .done {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 14px 0 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(95 211 141 / 0.1);
    color: #7fe0a6;
    font-size: 13px;
  }
  .match.unsure {
    grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1.4fr);
    cursor: default;
  }
  .kind {
    align-self: flex-start;
    margin-top: 3px;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
  }
  .kind.close {
    background: rgb(139 123 255 / 0.15);
    color: var(--accent-2);
  }
  .kind.weak {
    background: rgb(245 181 68 / 0.12);
    color: var(--warn);
  }
  .input.pick {
    height: 34px;
    padding: 0 8px;
    font-size: 12.5px;
    text-overflow: ellipsis;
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

  .how {
    color: var(--text-3);
    font-size: 12px;
    cursor: help;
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
