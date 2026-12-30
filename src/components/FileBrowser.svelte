<script>
  import { untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { api } from '../lib/api.js';
  import { openSettings } from '../lib/actions.js';
  import { basename, dirname, fmtCount } from '../lib/util.js';

  let dialog = $state();
  let filterInput = $state();
  let listEl = $state();
  let crumbsEl = $state();
  let listing = $state.raw(null);
  let loading = $state(false);
  let error = $state('');
  let filter = $state('');
  let selected = $state(null);
  const many = new SvelteSet(); // multi-select mode: every picked file, across folders
  let anchor = null;
  let suggestions = $state.raw([]);
  let found = $state.raw([]);
  let result = null;
  let uploadInput = $state();
  let uploading = $state(false);
  let navSeq = 0;
  let searchSeq = 0;
  let searchTimer;

  const req = $derived(ui.picker);
  const multi = $derived(Boolean(req?.multiple));
  const folderFiles = $derived((listing?.entries ?? []).filter((e) => !e.dir).map((e) => e.path));
  const fileMode = $derived(req?.mode === 'file');
  const inMusic = $derived(req?.scope === 'music');
  const fileIcon = $derived(req?.show === 'audio' ? 'note' : 'file');
  const shown = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    const entries = listing?.entries ?? [];
    return q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;
  });
  const elsewhere = $derived(found.filter((p) => !shown.some((e) => e.path === p)));
  const rootName = $derived(listing?.crumbs[0]?.name ?? '');

  $effect(() => {
    const r = ui.picker;
    if (!r) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => open(r));
  });

  // Keep the deepest breadcrumb in view.
  $effect(() => {
    void listing;
    if (crumbsEl) crumbsEl.scrollLeft = crumbsEl.scrollWidth;
  });

  async function open(r) {
    listing = null;
    error = '';
    filter = '';
    found = [];
    suggestions = [];
    selected = r.selected ?? null;
    many.clear();
    anchor = null;
    result = null;
    if (!dialog.open) dialog.showModal();
    if (matchMedia('(pointer: fine)').matches) filterInput?.focus();

    let start = r.start;
    if (r.track) {
      try {
        const m = await api(`/tracks/${encodeURIComponent(r.track.id)}/local-matches`);
        if (ui.picker !== r) return;
        suggestions = m.files;
        if (!r.multiple) selected ??= m.files[0] ?? null; // so the best guess is one click away
        start ??= m.start;
      } catch {}
    }
    await go(start ?? '', { fallback: true });
  }

  async function go(at, { fallback = false } = {}) {
    const r = ui.picker;
    if (!r) return;
    const seq = ++navSeq;
    loading = true;
    try {
      const params = new URLSearchParams({ scope: r.scope, show: r.show ?? '', path: at ?? '' });
      const data = await api(`/browse?${params}`);
      if (seq !== navSeq) return;
      listing = data;
      error = '';
      filter = '';
      found = [];
      listEl?.scrollTo(0, 0);
    } catch (err) {
      if (seq !== navSeq) return;
      if (fallback && at) return go(''); // the start folder is gone: show the top instead
      error = err.message;
    } finally {
      if (seq === navSeq) loading = false;
    }
  }

  function onfilter() {
    clearTimeout(searchTimer);
    searchSeq++;
    const q = filter.trim();
    if (!inMusic || !fileMode || q.length < 2) {
      found = [];
      return;
    }
    searchTimer = setTimeout(async () => {
      const seq = ++searchSeq;
      try {
        const { files } = await api(`/local-files?q=${encodeURIComponent(q)}`);
        if (seq === searchSeq) found = files;
      } catch {}
    }, 200);
  }

  function onFilterKey(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const only = shown.length === 1 ? shown[0] : null;
    if (only?.dir) go(only.path);
    else if (only) pickFile(only.path, e);
    else if (multi && many.size) choose([...many]);
    else if (fileMode && selected) choose(selected);
  }

  /** Click on a file: select it (single mode) or toggle it, Shift for a range (multi mode). */
  function pickFile(p, e) {
    if (!multi) {
      selected = p;
      return;
    }
    const order = [...shown.filter((x) => !x.dir).map((x) => x.path), ...elsewhere, ...suggestions];
    if (e?.shiftKey && anchor && order.includes(anchor) && order.includes(p)) {
      const [i, j] = [order.indexOf(anchor), order.indexOf(p)].sort((a, b) => a - b);
      for (const x of order.slice(i, j + 1)) many.add(x);
    } else if (many.has(p)) many.delete(p);
    else many.add(p);
    anchor = p;
  }

  function selectFolder() {
    const all = folderFiles.every((p) => many.has(p));
    for (const p of folderFiles) {
      if (all) many.delete(p);
      else many.add(p);
    }
  }

  function choose(p) {
    result = p;
    dialog.close();
  }

  /**
   * (`req.upload`: { to, accept }) A file from this device instead, a phone say, where the file
   * isn't on the computer Playlister runs on: sent there, and chosen as if picked here.
   */
  async function upload(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    uploading = true;
    error = '';
    try {
      const r = await api(`${req.upload.to}?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, raw: true });
      choose(r.path);
    } catch (err) {
      error = err.message;
    } finally {
      uploading = false;
    }
  }

  function onclose() {
    clearTimeout(searchTimer);
    const r = ui.picker;
    ui.picker = null;
    r?.resolve(result);
  }

  function toSettings() {
    dialog.close();
    openSettings();
  }
</script>

{#snippet file(p, withDir)}
  <button
    class={['entry', 'file', { on: multi ? many.has(p) : selected === p }]}
    title={p}
    onclick={(e) => pickFile(p, e)}
    ondblclick={() => choose(multi ? [...new Set([...many, p])] : p)}
  >
    <span class="ico"><Icon name={fileIcon} /></span>
    <span class="name">
      {basename(p)}
      {#if withDir}<small>{dirname(p) || rootName}</small>{/if}
    </span>
    {#if multi ? many.has(p) : selected === p}<span class="tick"><Icon name="check" /></span>{/if}
  </button>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class="picker"
  aria-label={req?.title}
  {onclose}
  onclick={(e) => e.target === dialog && dialog.close()}
>
  {#if req}
    <div class="wrap">
      <header>
        <div class="titles">
          <h2>{req.title}</h2>
          {#if req.track}
            <p class="sub">
              <b>{req.track.title || 'Untitled'}</b>
              {#if req.track.artist}<span class="dot">·</span>{req.track.artist}{/if}
              {#if req.track.album}<span class="dot">·</span>{req.track.album}{/if}
            </p>
          {:else if req.subtitle}
            <p class="sub">{req.subtitle}</p>
          {/if}
        </div>
        <button class="icon-btn" aria-label="Close" onclick={() => dialog.close()}><Icon name="x" /></button>
      </header>

      {#if listing?.places?.length}
        <div class="places">
          {#each listing.places as p (p.path)}
            <button class={['place', { on: listing.path === p.path }]} onclick={() => go(p.path)} title={p.path}>
              <Icon name={p.icon} />{p.name}
            </button>
          {/each}
        </div>
      {/if}

      <div class="nav">
        <button
          class="icon-btn sm"
          title="Up one folder"
          aria-label="Up one folder"
          disabled={listing?.parent == null}
          onclick={() => go(listing.parent)}
        >
          <Icon name="parent" />
        </button>
        <div class="crumbs" bind:this={crumbsEl}>
          {#each listing?.crumbs ?? [] as c, i (c.path)}
            {#if i}<span class="chev"><Icon name="chevron" /></span>{/if}
            <button class={['crumb', { here: i === listing.crumbs.length - 1 }]} onclick={() => go(c.path)}>{c.name}</button>
          {/each}
        </div>
      </div>

      <label class="filter">
        <Icon name="search" />
        <input
          bind:this={filterInput}
          bind:value={filter}
          oninput={onfilter}
          onkeydown={onFilterKey}
          placeholder={inMusic && fileMode ? 'Filter this folder, or search all your music…' : 'Filter this folder…'}
          autocomplete="off"
          spellcheck="false"
        />
      </label>

      <div class={['list', { loading }]} bind:this={listEl}>
        {#if suggestions.length && !filter.trim()}
          <div class="section"><Icon name="sparkles" />Likely matches</div>
          {#each suggestions as p (p)}{@render file(p, true)}{/each}
          <div class="section"><Icon name="folder" />This folder</div>
        {/if}

        {#if error}
          <div class="msg error">
            <Icon name="alert" /><span>{error}</span>
            {#if inMusic && !listing}
              <button class="btn ghost sm" onclick={toSettings}><Icon name="settings" />Change local music folder</button>
            {/if}
          </div>
        {/if}

        {#if multi && folderFiles.length && !filter.trim()}
          <div class="folder-tools">
            <button class="btn ghost sm" onclick={selectFolder}>
              <Icon name="check" />{folderFiles.every((p) => many.has(p)) ? 'Unselect' : 'Select'} all {fmtCount(folderFiles.length)} files here
            </button>
          </div>
        {/if}

        {#each shown as e (e.path)}
          {#if e.dir}
            <button class="entry" onclick={() => go(e.path)}>
              <span class="ico dir"><Icon name="folder" /></span>
              <span class="name">{e.name}</span>
              <span class="chev"><Icon name="chevron" /></span>
            </button>
          {:else}
            {@render file(e.path, false)}
          {/if}
        {:else}
          {#if listing && !loading}
            <p class="msg">
              {#if filter.trim()}
                Nothing in this folder matches.
              {:else if fileMode}
                No {{ audio: 'audio', json: 'JSON', export: '.zip or .json' }[req.show] ?? 'matching'} files or folders here.
              {:else}
                No folders in here.
              {/if}
            </p>
          {/if}
        {/each}

        {#if listing?.truncated}<p class="msg">Showing the first {fmtCount(listing.entries.length)} items.</p>{/if}

        {#if elsewhere.length}
          <div class="section"><Icon name="search" />Elsewhere in {rootName}</div>
          {#each elsewhere as p (p)}{@render file(p, true)}{/each}
        {/if}
      </div>

      <footer>
        <span class="current" title={multi ? [...many].join('\n') : fileMode ? selected : listing?.display}>
          {#if multi}
            {many.size ? `${fmtCount(many.size)} ${many.size === 1 ? 'file' : 'files'} selected` : 'Click files to select them'}
          {:else}
            <bdi>{fileMode ? (selected ?? 'No file selected') : (listing?.display ?? '')}</bdi>
          {/if}
        </span>
        {#if req.upload}
          <input type="file" accept={req.upload.accept} hidden bind:this={uploadInput} onchange={upload} />
          <button class="btn ghost" disabled={uploading} onclick={() => uploadInput.click()} title="A file on this phone or computer, rather than on the one Playlister runs on">
            <Icon name="upload" />{uploading ? 'Uploading…' : 'Upload from this device'}
          </button>
        {/if}
        <button class="btn ghost" onclick={() => dialog.close()}>Cancel</button>
        {#if multi}
          <button class="btn primary" disabled={!many.size} onclick={() => choose([...many])}>
            {req.confirm ?? 'Add'} {many.size || ''} {many.size === 1 ? 'file' : 'files'}
          </button>
        {:else if fileMode}
          <button class="btn primary" disabled={!selected} onclick={() => choose(selected)}>Choose file</button>
        {:else}
          <button class="btn primary" disabled={!listing} onclick={() => choose(listing.path)}>Use this folder</button>
        {/if}
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .picker {
    width: min(660px, calc(100vw - 24px));
    height: min(680px, calc(var(--room) - 32px));
  }
  .wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  header {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 20px 16px 12px 24px;
  }
  .titles {
    flex: 1;
    min-width: 0;
  }
  h2 {
    margin: 4px 0 0;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .sub {
    margin: 4px 0 0;
    overflow: hidden;
    color: var(--text-2);
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub b {
    color: var(--text);
    font-weight: 600;
  }
  .dot {
    margin: 0 6px;
    opacity: 0.5;
  }

  .places {
    display: flex;
    gap: 6px;
    padding: 0 24px 10px;
    overflow-x: auto;
  }
  .place {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 7px;
    height: 30px;
    padding: 0 12px 0 10px;
    border-radius: 999px;
    border: 1px solid var(--border-2);
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 500;
    transition:
      background 0.15s,
      color 0.15s;
  }
  .place:hover,
  .place.on {
    background: var(--hover-strong);
    color: var(--text);
  }

  .nav {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 20px 0 18px;
  }
  .crumbs {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    white-space: nowrap;
  }
  .crumb {
    flex: none;
    max-width: 240px;
    padding: 5px 8px;
    overflow: hidden;
    border-radius: 7px;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 500;
    text-overflow: ellipsis;
  }
  .crumb:hover {
    background: var(--hover-strong);
    color: var(--text);
  }
  .crumb.here {
    color: var(--text);
    font-weight: 600;
  }
  .chev {
    display: grid;
    flex: none;
    color: var(--text-3);
    font-size: 13px;
  }

  .filter {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 10px 24px 6px;
    height: 38px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid var(--border-2);
    background: var(--input);
    color: var(--text-3);
    transition:
      border-color 0.15s,
      box-shadow 0.15s;
  }
  .filter:focus-within {
    border-color: rgb(139 123 255 / 0.75);
    box-shadow: 0 0 0 4px rgb(139 123 255 / 0.16);
  }
  .filter input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--text);
    font-size: 13.5px;
  }
  .filter input::placeholder {
    color: var(--text-3);
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 12px 12px;
    transition: opacity 0.15s;
  }
  .list.loading {
    opacity: 0.55;
  }
  .section {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 14px 12px 6px;
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.09em;
    text-transform: uppercase;
  }
  .section :global(svg) {
    font-size: 13px;
  }

  .entry {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 42px;
    padding: 6px 10px;
    border-radius: 10px;
    color: var(--text);
    font-size: 13.5px;
    text-align: left;
    transition: background 0.1s;
  }
  .entry:hover {
    background: var(--hover);
  }
  .entry.on {
    background: rgb(139 123 255 / 0.14);
    box-shadow: inset 0 0 0 1px rgb(139 123 255 / 0.35);
  }
  .ico {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: var(--panel-2);
    color: var(--text-2);
    font-size: 14px;
  }
  .ico.dir {
    color: var(--warn);
    background: rgb(245 181 68 / 0.1);
  }
  .entry.file .ico {
    color: var(--accent-2);
    background: rgb(139 123 255 / 0.1);
  }
  .name {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name small {
    overflow: hidden;
    color: var(--text-3);
    font-size: 12px;
    text-overflow: ellipsis;
  }
  .entry .chev {
    opacity: 0;
    transition: opacity 0.1s;
  }
  .entry:hover .chev {
    opacity: 1;
  }
  .tick {
    color: var(--accent-2);
    font-size: 16px;
  }

  .msg {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 10px;
    margin: 10px 10px 0;
    color: var(--text-3);
    font-size: 13px;
  }
  .msg.error {
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(255 93 108 / 0.1);
    color: #ff9aa4;
  }
  .msg.error span {
    flex: 1;
  }

  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 20px 18px 24px;
    border-top: 1px solid var(--border);
  }
  .folder-tools {
    padding: 6px 10px 2px;
  }
  .current {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--text-3);
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl; /* ellipsize the start of long paths, keep the file name */
    text-align: left;
  }
  .current bdi {
    direction: ltr;
  }

  @media (max-width: 560px) {
    header {
      padding: 16px 10px 10px 16px;
    }
    .places,
    .filter {
      margin-left: 16px;
      margin-right: 16px;
    }
    .places {
      padding: 0 0 10px;
      margin-top: 0;
    }
    .nav {
      padding: 0 12px 0 10px;
    }
    footer {
      flex-wrap: wrap;
      padding: 12px 16px 16px;
    }
    .current {
      flex-basis: 100%;
    }
    .current + .btn {
      margin-left: auto;
    }
  }
</style>
