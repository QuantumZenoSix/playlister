<script>
  import Icon from './Icon.svelte';
  import ShareStorageForm from './ShareStorageForm.svelte';
  import { api } from '../lib/api.js';
  import { store } from '../lib/store.svelte.js';
  import { ui, ask } from '../lib/ui.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { copyText, fmtAgo, playlistHref } from '../lib/util.js';

  /**
   * Settings → Sharing playlists: where shared playlists' pages go (ShareStorageForm), and every
   * page shared, to open, copy or stop sharing (server/sharing.js). Sharing itself is on each
   * playlist (Share, ShareDialog).
   */
  const storage = $derived(store.info.sharing?.storage ?? null);
  let editing = $state(false);
  let pages = $state([]);
  let notes = $state([]); // the last check's (or save's) warnings
  let checking = $state(false);
  let error = $state('');

  async function loadPages() {
    try {
      pages = (await api('/shares')).pages;
    } catch {}
  }
  loadPages();

  function saved(warnings) {
    notes = warnings;
    editing = false;
    toast(warnings.length ? 'Saved, with a warning' : 'Sharing is set up');
  }

  async function check() {
    checking = true;
    error = '';
    try {
      notes = (await api('/shares/check', { method: 'POST' })).warnings;
      if (!notes.length) toast('It all works: pages can be put there, opened by anyone, and deleted');
    } catch (err) {
      error = err.message;
    } finally {
      checking = false;
    }
  }

  async function remove() {
    const ok = await ask({
      title: 'Remove where pages go?',
      message: pages.length
        ? `The ${pages.length === 1 ? 'page already shared stays' : `${pages.length} pages already shared stay`} online (and can’t be updated or taken down from Playlister until it’s set up again). To take them down, stop sharing them first.`
        : 'The keys are deleted from this computer. You can set it up again any time.',
      confirm: 'Remove',
      danger: true,
    });
    if (!ok) return;
    try {
      await store.saveSettings({ shareStorage: null });
      notes = [];
      toast('Removed');
    } catch (err) {
      error = err.message;
    }
  }

  async function stop(p) {
    const ok = await ask({
      title: p.here ? `Stop sharing “${p.name}”?` : `Forget “${p.name}”?`,
      message: p.here
        ? 'The page is deleted: its link stops working for everyone you sent it to.'
        : 'It went to storage that isn’t set up here now, so Playlister can’t delete it: it stays online. Forget it anyway?',
      confirm: p.here ? 'Stop sharing' : 'Forget it',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/playlists/${encodeURIComponent(p.id)}/share${p.here ? '' : '?forget=1'}`, { method: 'DELETE' });
      await Promise.all([loadPages(), store.refresh()]);
      toast(p.here ? 'Not shared any more: the page is deleted' : 'Forgotten');
    } catch (err) {
      error = err.message;
    }
  }

  async function copy(url) {
    if (await copyText(url)) toast('Copied the link');
  }
</script>

{#if storage && !editing}
  <p class="note top">
    Shared playlists’ pages go to <code>{storage.where || storage.bucket}</code>.
    <span class="acts">
      <button type="button" class="act" onclick={() => (editing = true)}>Change</button>
      <button type="button" class="act" disabled={checking} onclick={check}>{checking ? 'Checking…' : 'Check'}</button>
      <button type="button" class="act danger" onclick={remove}>Remove</button>
    </span>
  </p>
{:else if !editing}
  <p class="note top">
    Share a playlist as a web page that anyone can open, no Playlister needed (<b>Share</b>, on a playlist): its tracks, with links
    to where they’re online, playing right in the page. Pages go to a bucket of yours (Amazon S3, Cloudflare R2, Backblaze B2 or
    similar). A page can also be downloaded instead, without any of this.
  </p>
  <div class="buttons"><button type="button" class="btn ghost sm" onclick={() => (editing = true)}><Icon name="share" />Set up sharing</button></div>
{:else}
  <ShareStorageForm onsaved={saved} oncancel={() => (editing = false)} />
{/if}

{#each notes as w (w)}
  <p class="note warn"><Icon name="alert" />{w}</p>
{/each}
{#if error}<p class="note err" role="alert"><Icon name="alert" />{error}</p>{/if}

{#if pages.length}
  <ul class="pages" aria-label="Shared playlists">
    {#each pages as p (p.id)}
      <li>
        <div class="name">
          {#if p.gone}
            <span class="title">{p.name}</span>
          {:else}
            <a class="title" href={playlistHref(p.name)} onclick={() => (ui.settings = false)}>{store.listById.get(p.id)?.name ?? p.name}</a>
          {/if}
          <span class="sub">
            {#if p.gone}its playlist was deleted ·{/if}
            {#if !p.here}not where pages go now ·{/if}
            {#if p.error}<span class="bad">couldn’t update: {p.error.message}</span> ·{/if}
            updated {fmtAgo(p.updatedAt)}{p.auto ? '' : ' · updates off'}
          </span>
        </div>
        <a class="icon-btn sm" href={p.url} target="_blank" rel="noopener noreferrer" title="Open the page" aria-label="Open the page of {p.name}"><Icon name="external" /></a>
        <button type="button" class="icon-btn sm" title="Copy the link" aria-label="Copy the link to {p.name}" onclick={() => copy(p.url)}><Icon name="copy" /></button>
        <button type="button" class="icon-btn sm" title={p.here ? 'Stop sharing' : 'Forget it'} aria-label="Stop sharing {p.name}" onclick={() => stop(p)}><Icon name="x" /></button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .note {
    margin: 0 0 10px;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .note code {
    overflow-wrap: anywhere;
  }
  .note.warn,
  .note.err {
    display: flex;
    gap: 8px;
    align-items: baseline;
  }
  .note.warn {
    color: var(--warn);
  }
  .note.err {
    color: var(--danger);
  }
  .note :global(svg) {
    flex: none;
    position: relative;
    top: 2px;
  }
  .acts {
    display: inline-flex;
    gap: 10px;
    margin-left: 6px;
  }
  .act {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent-2);
    font: inherit;
    font-size: 12.5px;
  }
  .act:hover:not(:disabled) {
    text-decoration: underline;
  }
  .act.danger {
    color: var(--danger);
  }
  .buttons {
    display: flex;
    gap: 8px;
  }
  .pages {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
  }
  .pages li {
    display: flex;
    gap: 4px;
    align-items: center;
    padding: 6px 4px 6px 10px;
    border-radius: 8px;
    background: var(--panel-2);
  }
  .name {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .title {
    overflow: hidden;
    color: var(--text);
    font-size: 13.5px;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  a.title:hover {
    text-decoration: underline;
  }
  .sub {
    color: var(--text-3);
    font-size: 12px;
  }
  .bad {
    color: var(--warn);
  }
</style>
