<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import ShareStorageForm from './ShareStorageForm.svelte';
  import { ui, ask } from '../lib/ui.svelte.js';
  import { api, download } from '../lib/api.js';
  import { store } from '../lib/store.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { copyText, fmtAgo } from '../lib/util.js';

  /**
   * Sharing a playlist (ui.share = { playlistId }) as a web page anyone can open, no Playlister
   * needed (server/sharing.js): its tracks, with links to where they're online, playing right in
   * the page. It goes to a bucket set up here (or in Settings → Sharing) and keeps its address;
   * it's put up again when the playlist changes, unless you say not to. Or download the page, to
   * send it or put it anywhere.
   */
  let dialog = $state();
  let view = $state(null); // GET /playlists/:id/share: { storage, share, counts }
  let error = $state('');
  let busy = $state(''); // what's being done: 'share' | 'stop' | 'auto' | 'file'
  let setup = $state(false); // the storage form, open
  let warnings = $state([]);
  let auto = $state(true); // (for sharing it the first time)

  const id = $derived(ui.share?.playlistId ?? null);
  const list = $derived(id ? store.listById.get(id) : null);
  const storage = $derived(store.info.sharing?.storage ?? null);
  const share = $derived(view?.share ?? null);
  const counts = $derived(view?.counts ?? null);
  /** Links looked for, for the tracks not online (server: sharing.js startLinking). */
  const linking = $derived(view?.linking ?? null);
  const offline = $derived(counts ? counts.local + counts.broken + counts.none : 0);

  let polling = null;
  async function load() {
    clearTimeout(polling);
    const before = view?.linking?.status;
    try {
      view = await api(`/playlists/${encodeURIComponent(id)}/share`, { background: true });
      error = '';
    } catch (err) {
      error = err.message;
      return;
    }
    // (While links are looked for: again in a moment. When it's done, the library has them too.)
    if (view?.linking?.status === 'running' && ui.share) polling = setTimeout(load, 1500);
    else if (before === 'running') store.refresh();
  }

  async function lookAgain() {
    busy = 'links';
    try {
      await api(`/playlists/${encodeURIComponent(id)}/share/links`, { method: 'POST' });
      await load();
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }
  const LABEL = { youtube: 'YouTube', spotify: 'Spotify', bandcamp: 'Bandcamp' };
  const listed = (found) => found.map((f) => `“${f.title}” (${LABEL[f.source] ?? f.source})`).join(', ');
  /** What the link check found: "Checked its 45 links: 2 had stopped working, 1 replaced." */
  function checkedText(c) {
    if (!c.links) return '';
    const broken = c.broken
      ? `${c.broken === 1 ? 'one had' : `${c.broken} had`} stopped working${c.replaced ? `, ${c.replaced} replaced` : ''}`
      : c.links === 1
        ? 'it works'
        : 'they all work';
    return `Checked its ${plural(c.links, 'link')}: ${broken}.`;
  }
  /** "the track", "the 3 tracks", "1 of the 3 tracks" */
  const foundOf = (l) =>
    l.found.length === l.total ? (l.total === 1 ? 'the track' : `the ${l.total} tracks`) : `${l.found.length} of the ${l.total} tracks`;

  $effect(() => {
    if (!ui.share) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      view = null;
      error = '';
      busy = '';
      warnings = [];
      auto = true;
      setup = !store.info.sharing?.storage;
      if (!dialog.open) dialog.showModal();
      load();
    });
  });

  const close = () => {
    clearTimeout(polling);
    ui.share = null;
  };

  async function publish() {
    busy = 'share';
    error = '';
    try {
      const before = share?.url ?? null; // (as it was: load() below brings the new one)
      const rec = await api(`/playlists/${encodeURIComponent(id)}/share`, { method: 'POST', body: share ? {} : { auto } });
      await Promise.all([load(), store.refresh()]);
      if (rec.url !== before) copyText(rec.url).then((ok) => ok && toast('Shared: the link is copied'));
      else toast('The page is up to date');
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  async function setAuto(on) {
    busy = 'auto';
    try {
      await api(`/playlists/${encodeURIComponent(id)}/share`, { method: 'PATCH', body: { auto: on } });
      await load();
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  async function stop() {
    const here = share?.here !== false;
    const ok = await ask({
      title: here ? 'Stop sharing?' : 'Forget this page?',
      message: here
        ? `The page is deleted: its link stops working for everyone you sent it to. You can share “${list?.name ?? 'it'}” again later (at a new address).`
        : 'It went to storage that isn’t set up here now, so Playlister can’t delete it: it stays online. Forget it anyway?',
      confirm: here ? 'Stop sharing' : 'Forget it',
      danger: true,
    });
    if (!ok) return;
    busy = 'stop';
    error = '';
    try {
      await api(`/playlists/${encodeURIComponent(id)}/share${here ? '' : '?forget=1'}`, { method: 'DELETE' });
      await Promise.all([load(), store.refresh()]);
      toast(here ? 'Not shared any more: the page is deleted' : 'Forgotten');
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  async function saveFile() {
    busy = 'file';
    try {
      const name = await download(`/playlists/${encodeURIComponent(id)}/share/file`, {});
      toast(`Saved ${name}: send it, or put it on any website`);
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  async function copy() {
    if (await copyText(share.url)) toast('Copied the link');
  }

  function stored(w) {
    warnings = w;
    setup = false;
    toast(w.length ? 'Saved, with a warning' : 'Sharing is set up');
    load();
  }

  const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="share" aria-label="Share a playlist" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.share}
    <div class="wrap">
      <header>
        <span class="logo"><Icon name="share" /></span>
        <div>
          <h2>Share “{list?.name ?? 'playlist'}”</h2>
          <p>
            A web page of this playlist that anyone can open, no Playlister needed: its tracks, with links to where they’re online,
            and they play right in the page (from YouTube, SoundCloud or Spotify).
          </p>
        </div>
        <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        {#if counts}
          <ul class="counts">
            <li>
              <Icon name="play" /><span
                ><b>{plural(counts.playable, 'track')}</b> of {counts.tracks.toLocaleString()} play in the page{#if counts.linked > counts.playable}; {plural(
                    counts.linked - counts.playable,
                    'more link',
                    'more link',
                  )} out (Bandcamp, or videos kept on YouTube){/if}</span
              >
            </li>
            {#if counts.local}
              <li class="dim">
                <Icon name="drive" /><span
                  ><b>{plural(counts.local, 'track')}</b>
                  {counts.local === 1 ? 'is' : 'are'} only a file on this computer: listed, marked “{view.notes.local.short}” (the file isn’t shared)</span
                >
              </li>
            {/if}
            {#if counts.broken}
              <li class="dim">
                <Icon name="alert" /><span
                  ><b>{plural(counts.broken, 'track')}</b> only {counts.broken === 1 ? 'has links' : 'have links'} that stopped working: listed, marked
                  “{view.notes.broken.short}”</span
                >
              </li>
            {/if}
          </ul>
        {:else if !error}
          <p class="loading">Looking at the playlist…</p>
        {/if}

        {#if share && linking?.status === 'running' && linking.phase === 'checking'}
          <p class="note" aria-live="polite">
            <Icon name="pulse" />Checking its links, so what’s stopped working is fixed before anyone opens it…
            {#if linking.of}{linking.checked} of {linking.of}{/if}
          </p>
        {:else if share && linking?.status === 'running'}
          <p class="note" aria-live="polite">
            <Icon name="sparkles" />Looking for links for the {linking.total ? plural(linking.total, 'track') : 'tracks'} not online
            (another copy in your library, else a clear match on YouTube, Spotify or Bandcamp)…
            {#if linking.total}{linking.done} of {linking.total}{/if}{#if linking.found.length}: found {linking.found.length} so far{/if}
          </p>
        {:else if share && linking?.status === 'done' && (linking.total || linking.checked)}
          <p class={['note', { ok: linking.found.length || (linking.checked && !linking.total) }]} aria-live="polite">
            <Icon name={linking.found.length || !linking.total ? 'check' : 'sparkles'} />
            <span>
              {#if linking.checked}
                {checkedText(linking.checked)}
              {/if}
              {#if !linking.total}
                <!-- (every track has a working link: nothing to look for) -->
              {:else if linking.found.length}
                Found {linking.found.length === 1 ? 'a link' : 'links'} for {foundOf(linking)} not online: {listed(linking.found)}.
                {linking.found.length === 1 ? 'It’s' : 'They’re'} linked in your library too{share.auto ? ', and on the page' : ' (Update now puts them on the page)'}.
                {#if linking.total > linking.found.length}The other {linking.total - linking.found.length === 1 ? 'one stays' : `${linking.total - linking.found.length} stay`} marked
                  on the page.{/if}
              {:else}
                No clear match for the {plural(linking.total, 'track')} not online: {linking.total === 1 ? 'it stays' : 'they stay'} marked on the page.
              {/if}
              {#if linking.stopped}{linking.stopped}: it stopped there.{/if}
              {#if offline && share.here}
                <button type="button" class="linklike" disabled={busy === 'links'} onclick={lookAgain}>Look again</button>
              {/if}
            </span>
          </p>
        {:else if share?.here && offline && !linking}
          <p class="note">
            <Icon name="sparkles" /><span
              >{plural(offline, 'track')} not online: <button type="button" class="linklike" disabled={busy === 'links'} onclick={lookAgain}
                >look for links</button
              > (another copy in your library, else a clear match on YouTube, Spotify or Bandcamp)</span
            >
          </p>
        {/if}

        {#if share}
          <div class="link">
            <input class="input mono" value={share.url} readonly aria-label="The page’s address" onfocus={(e) => e.currentTarget.select()} />
            <button type="button" class="btn ghost" onclick={copy}><Icon name="copy" />Copy</button>
            <a class="btn ghost" href={share.url} target="_blank" rel="noopener noreferrer"><Icon name="external" />Open</a>
          </div>
          {#if !share.here}
            <p class="note warn">
              <Icon name="alert" />This page went to storage that isn’t the one set up now, so it can’t be updated (or deleted) from here.
              Share it again to put it where pages go now, at a new address.
            </p>
          {:else if share.error}
            <p class="note warn"><Icon name="alert" />Couldn’t update it {fmtAgo(share.error.at)}: {share.error.message}</p>
          {:else if share.current}
            <p class="note ok"><Icon name="check" />Up to date (updated {fmtAgo(share.updatedAt)})</p>
          {:else}
            <p class="note">
              <Icon name="clock" />The playlist changed since {fmtAgo(share.updatedAt)}{share.auto
                ? ': the page follows once it’s been still for a minute'
                : ': Update now puts that on the page'}.
            </p>
          {/if}
          {#if share.here}
            <label class="check">
              <input type="checkbox" checked={share.auto} disabled={busy === 'auto'} onchange={(e) => setAuto(e.currentTarget.checked)} />
              <span>Update the page when the playlist changes <small>(links that stop working are fixed on it either way)</small></span>
            </label>
          {/if}
        {:else if storage && !setup}
          <p class="where">
            It goes to <code>{storage.where || storage.bucket}</code>, at an address of its own that’s hard to guess: only people you send it to will
            find it. <button type="button" class="linklike" onclick={() => (setup = true)}>Change</button>
          </p>
          <label class="check">
            <input type="checkbox" bind:checked={auto} />
            <span>Update the page when the playlist changes <small>(links that stop working are fixed on it either way)</small></span>
          </label>
        {/if}

        {#if setup}
          <section class="setup">
            <h3>{storage ? 'Where shared pages go' : 'First, where shared pages go'}</h3>
            {#if !storage}
              <p class="sub">
                A bucket of yours on Amazon S3, Cloudflare R2, Backblaze B2 or similar, whose files anyone can open (pages are small: under
                100 KB for 100 tracks). Set it up once. Or <button type="button" class="linklike" onclick={saveFile}>download the page</button>
                instead, to send it or put it on a website yourself.
              </p>
            {/if}
            <ShareStorageForm onsaved={stored} oncancel={storage ? () => (setup = false) : null} submit={storage ? 'Save' : 'Save and continue'} />
          </section>
        {/if}

        {#each warnings as w (w)}
          <p class="note warn"><Icon name="alert" />{w}</p>
        {/each}
        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        {#if share}
          <button type="button" class="btn ghost danger-text" disabled={!!busy} onclick={stop}>{share.here ? 'Stop sharing' : 'Forget it'}</button>
        {/if}
        <span class="grow"></span>
        <a class="btn ghost" href="/api/share-preview/{encodeURIComponent(id ?? '')}" target="_blank" rel="noopener" title="See the page as it would be">
          <Icon name="external" />Preview
        </a>
        <button type="button" class="btn ghost" disabled={busy === 'file'} onclick={saveFile} title="Save the page as a file: send it, or put it anywhere">
          <Icon name="download" /><span class="label">Download</span>
        </button>
        {#if storage && !setup}
          {#if !share}
            <button type="button" class="btn primary" disabled={!!busy || !counts} onclick={publish}>{busy === 'share' ? 'Sharing…' : 'Share'}</button>
          {:else if share.here && (!share.current || share.error)}
            <button type="button" class="btn primary" disabled={!!busy} onclick={publish}>{busy === 'share' ? 'Updating…' : 'Update now'}</button>
          {:else if !share.here}
            <button type="button" class="btn primary" disabled={!!busy} onclick={publish}>{busy === 'share' ? 'Sharing…' : 'Share it again'}</button>
          {:else}
            <button type="button" class="btn primary" onclick={close}>Done</button>
          {/if}
        {/if}
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .share {
    width: min(640px, calc(100vw - 24px));
  }
  .wrap {
    display: flex;
    flex-direction: column;
    max-height: calc(var(--room) - 34px);
  }
  header {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 22px 16px 6px 24px;
  }
  header > div {
    flex: 1;
    min-width: 0;
  }
  .logo {
    display: grid;
    flex: none;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: 12px;
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent-2);
    font-size: 20px;
  }
  h2 {
    margin: 2px 0 6px;
    overflow: hidden;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  header p {
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow-y: auto;
    padding: 14px 24px 16px;
  }
  .counts {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--panel-2);
    list-style: none;
    font-size: 13px;
  }
  .counts li {
    display: flex;
    gap: 10px;
    align-items: baseline;
    color: var(--text);
  }
  .counts li.dim {
    color: var(--text-2);
  }
  .counts :global(svg) {
    flex: none;
    position: relative;
    top: 2px;
    color: var(--text-3);
    font-size: 14px;
  }
  .counts b {
    font-weight: 600;
  }
  .loading {
    margin: 0;
    color: var(--text-3);
    font-size: 13px;
  }
  .link {
    display: flex;
    gap: 8px;
  }
  .link .input {
    flex: 1;
    min-width: 0;
  }
  .mono {
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 12.5px;
  }
  .note {
    display: flex;
    gap: 8px;
    align-items: baseline;
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.5;
  }
  .note :global(svg) {
    flex: none;
    position: relative;
    top: 2px;
  }
  .note.ok :global(svg) {
    color: #4ade80;
  }
  .note.warn {
    color: var(--warn);
  }
  .where {
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .where code {
    overflow-wrap: anywhere;
  }
  .check {
    display: flex;
    gap: 10px;
    align-items: center;
    color: var(--text);
    font-size: 13.5px;
    cursor: pointer;
  }
  .check input {
    accent-color: var(--accent);
  }
  .check small {
    color: var(--text-3);
    font-size: 12px;
  }
  .setup {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 4px;
  }
  .setup h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 650;
  }
  .setup .sub {
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--danger);
    font-size: 13px;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
  }
  .grow {
    flex: 1;
  }
  .linklike {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent-2);
    font: inherit;
  }
  .linklike:hover {
    text-decoration: underline;
  }
  @media (max-width: 560px) {
    header {
      padding: 18px 12px 4px 16px;
    }
    .body {
      padding: 12px 16px 14px;
    }
    footer {
      flex-wrap: wrap; /* (Download keeps its label: the buttons wrap if they must) */
      padding: 12px 16px 16px;
    }
  }
</style>
