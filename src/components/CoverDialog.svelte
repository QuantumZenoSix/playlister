<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { api } from '../lib/api.js';
  import { undoable } from '../lib/undo.js';
  import { fmtCount } from '../lib/util.js';

  /**
   * "Choose cover…": the covers a track's own links have and the ones other tracks of its album
   * show (right away), album covers found by searching Apple Music, Spotify and Bandcamp (as soon as
   * they arrive; the search words can be changed), or a pasted image link. The choice can go to
   * every track of the album. ui.coverPicker = { trackId }
   */
  let dialog = $state();
  let own = $state.raw(null); // { current, chosen, album: { name, ids }, query, candidates }
  let found = $state.raw([]); // search results
  let errors = $state.raw([]);
  let searching = $state(false);
  let query = $state('');
  let picked = $state('');
  let pasted = $state('');
  let pastedOk = $state(false);
  let wholeAlbum = $state(true);
  let busy = $state(false);
  let error = $state('');
  let broken = $state([]); // images that didn't load
  let loadSeq = 0;
  let searchSeq = 0;

  const id = $derived(ui.coverPicker?.trackId ?? null);
  const track = $derived(id ? store.byId.get(id) : null);
  const albumCount = $derived(own?.album.ids.length ?? 1);
  const ownList = $derived((own?.candidates ?? []).filter((c) => !broken.includes(c.thumb)));
  const foundList = $derived(found.filter((c) => !broken.includes(c.thumb) && !own?.candidates.some((o) => o.url === c.url)));
  const changed = $derived(Boolean(picked) && picked !== (own?.chosen || own?.current));

  $effect(() => {
    const req = ui.coverPicker;
    if (!req) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      own = null;
      found = [];
      errors = [];
      query = '';
      picked = '';
      pasted = '';
      pastedOk = false;
      wholeAlbum = true;
      busy = false;
      error = '';
      broken = [];
      if (!dialog.open) dialog.showModal();
      load(req.trackId);
    });
  });

  const close = () => (ui.coverPicker = null);
  const enc = encodeURIComponent;

  async function load(trackId) {
    const n = ++loadSeq;
    try {
      const r = await api(`/tracks/${enc(trackId)}/covers`, { background: true });
      if (n !== loadSeq) return;
      own = r;
      query = r.query;
      picked = r.chosen || r.current;
      search();
    } catch (err) {
      if (n === loadSeq) error = err.message;
    }
  }

  async function search() {
    if (!id || !query.trim()) return;
    const n = ++searchSeq;
    searching = true;
    errors = [];
    try {
      const r = await api(`/tracks/${enc(id)}/covers?search=1&q=${enc(query.trim())}`, { background: true });
      if (n !== searchSeq) return;
      found = r.candidates;
      errors = r.errors;
    } catch (err) {
      if (n === searchSeq) errors = [err.message];
    } finally {
      if (n === searchSeq) searching = false;
    }
  }

  async function apply(url) {
    if (!track || !own) return;
    busy = true;
    error = '';
    const ids = wholeAlbum && albumCount > 1 ? own.album.ids : [track.id];
    try {
      const { changed: n, before } = await store.setCover(ids.map((tid) => ({ id: tid, url })));
      close();
      if (n) {
        const what = ids.length > 1 ? `${fmtCount(ids.length)} tracks of “${own.album.name}”` : `“${track.title}”`;
        undoable(url ? `Changed the cover of ${what}` : `Back to the automatic cover for ${what}`, () => store.setCover(before), { duration: 10_000 });
      }
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }

  function onPaste() {
    pastedOk = false;
    const url = pasted.trim();
    if (!/^https:\/\/\S+$/.test(url)) return;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (pasted.trim() !== url) return;
      pastedOk = true;
      picked = url;
    };
    img.src = url;
  }
</script>

{#snippet tile(c)}
  <button
    type="button"
    class={['tile', { on: picked === c.url }]}
    title="{c.label} ({c.from})"
    aria-pressed={picked === c.url}
    onclick={() => (picked = c.url)}
  >
    <img src={c.thumb} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={() => (broken = [...broken, c.thumb])} />
    {#if c.url === own?.current}<span class="badge">Now</span>{/if}
    <span class="cap"><b>{c.from}</b>{c.label}</span>
  </button>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="covers" aria-label="Choose a cover" onclose={close} onclick={(e) => e.target === dialog && close()}>
  <div class="wrap">
    <header>
      <div>
        <h2><span class="logo"><Icon name="image" /></span>Choose a cover</h2>
        {#if track}<p class="sub"><b>{track.title}</b> · {[track.artist, track.album].filter(Boolean).join(' · ')}</p>{/if}
      </div>
      <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
    </header>

    <div class="body">
      {#if !own && !error}
        <p class="note">Looking at its links…</p>
      {:else if own}
        <h3>From its links and your library</h3>
        {#if ownList.length}
          <div class="grid">
            {#each ownList as c (c.url)}{@render tile(c)}{/each}
          </div>
        {:else}
          <p class="note">None yet: pick one found online below, or paste a link.</p>
        {/if}

        <h3>Found online</h3>
        <form
          class="search"
          onsubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <input class="input" bind:value={query} placeholder="Artist and album" aria-label="Search for covers" />
          <button class="btn ghost sm" disabled={searching || !query.trim()}><Icon name="search" />Search</button>
        </form>
        {#if searching}
          <p class="note">Searching Apple Music, Spotify and Bandcamp…</p>
        {:else if foundList.length}
          <div class="grid">
            {#each foundList as c (c.url)}{@render tile(c)}{/each}
          </div>
        {:else}
          <p class="note">Nothing found for “{query}”. Try other words, or paste a link.</p>
        {/if}
        {#if errors.length}<p class="note">Couldn’t search {errors.join('; ')}</p>{/if}

        <h3>Or paste an image link</h3>
        <div class="paste">
          <input class="input" bind:value={pasted} oninput={onPaste} placeholder="https://…" aria-label="Image link" />
          {#if pastedOk}
            <button type="button" class={['tile', 'small', { on: picked === pasted.trim() }]} onclick={() => (picked = pasted.trim())}>
              <img src={pasted.trim()} alt="" referrerpolicy="no-referrer" />
            </button>
          {:else if pasted.trim()}
            <small class="note">{pasted.trim().startsWith('https://') ? 'Loading…' : 'It has to start with https://'}</small>
          {/if}
        </div>
      {/if}
      {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
    </div>

    <footer>
      {#if albumCount > 1}
        <label class="all">
          <input type="checkbox" bind:checked={wholeAlbum} />
          All {fmtCount(albumCount)} tracks of “{own.album.name}”
        </label>
      {/if}
      <span class="grow"></span>
      {#if track?.coverChosen}
        <button class="btn ghost" disabled={busy} onclick={() => apply('')} title="Show the cover Playlister finds by itself again">Automatic</button>
      {/if}
      <button class="btn ghost" onclick={close}>Cancel</button>
      <button class="btn primary" disabled={busy || !changed} onclick={() => apply(picked)}>{busy ? 'Saving…' : 'Use this cover'}</button>
    </footer>
  </div>
</dialog>

<style>
  .covers {
    width: min(760px, calc(100vw - 24px));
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
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .logo {
    display: grid;
    color: var(--accent-2);
    font-size: 20px;
  }
  .sub {
    margin: 6px 0 0;
    color: var(--text-2);
    font-size: 13px;
  }
  .sub b {
    color: var(--text);
    font-weight: 600;
  }
  .body {
    overflow-y: auto;
    padding: 4px 24px 8px;
  }
  h3 {
    margin: 16px 0 8px;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 600;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
    gap: 10px;
  }
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    padding: 6px;
    border-radius: 10px;
    text-align: left;
  }
  .tile:hover {
    background: var(--hover);
  }
  .tile.on {
    background: rgb(139 123 255 / 0.14);
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .tile img {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    border-radius: 6px;
    object-fit: cover;
    background: var(--hover);
  }
  .tile.small {
    width: 72px;
    flex: none;
  }
  .badge {
    position: absolute;
    top: 10px;
    left: 10px;
    padding: 1px 6px;
    border-radius: 6px;
    background: rgb(0 0 0 / 0.7);
    color: #fff;
    font-size: 11px;
    font-weight: 600;
  }
  .cap {
    display: flex;
    flex-direction: column;
    min-width: 0;
    color: var(--text-3);
    font-size: 11.5px;
    line-height: 1.35;
  }
  .cap,
  .cap b {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cap b {
    color: var(--text-2);
    font-weight: 600;
  }
  .search,
  .paste {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }
  .search .input,
  .paste .input {
    flex: 1;
    min-width: 0;
  }
  .note {
    margin: 6px 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 12px 0 0;
    color: var(--danger);
    font-size: 13px;
  }
  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
  }
  .all {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text-2);
    font-size: 13px;
    cursor: pointer;
  }
  .all input {
    accent-color: var(--accent);
  }
  .grow {
    flex: 1;
  }
</style>
