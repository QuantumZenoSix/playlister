<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount } from '../lib/util.js';

  /**
   * Importing a newer Spotify export, without removing anything: first what it adds, then (in its
   * own step) anything you removed before that the export would bring back, which you tick to
   * re-add. ui.importer = { file, fileName, preview }.
   */
  let dialog = $state();
  let step = $state('summary'); // 'summary' | 'removed'
  let readd = $state({}); // `${playlistId}|${trackId}` → true
  let restore = $state({}); // deleted playlist name → true
  let busy = $state(false);
  let error = $state('');

  const req = $derived(ui.importer);
  const p = $derived(req?.preview);
  const hasRemoved = $derived(Boolean(p?.removedBefore.length || p?.deletedPlaylists.length));
  const adds = $derived(p ? p.newPlaylists.length + p.updates.length : 0);
  const chosen = $derived(Object.values(readd).filter(Boolean).length + Object.values(restore).filter(Boolean).length);
  const plural = (n, w, many = `${w}s`) => `${fmtCount(n)} ${n === 1 ? w : many}`;

  $effect(() => {
    if (!ui.importer) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      step = 'summary';
      readd = {};
      restore = {};
      busy = false;
      error = '';
      if (!dialog.open) dialog.showModal();
    });
  });

  const close = () => (ui.importer = null);

  function next() {
    if (hasRemoved && step === 'summary') step = 'removed';
    else apply();
  }

  function selectAll(on) {
    readd = Object.fromEntries(p.removedBefore.flatMap((r) => r.tracks.map((t) => [`${r.playlistId}|${t.id}`, on])));
    restore = Object.fromEntries(p.deletedPlaylists.map((d) => [d.name, on]));
  }

  async function apply() {
    busy = true;
    error = '';
    try {
      const r = await store.importApply({
        file: req.file,
        readd: Object.entries(readd)
          .filter(([, on]) => on)
          .map(([k]) => ({ playlistId: k.split('|')[0], trackId: k.split('|')[1] })),
        restore: Object.entries(restore)
          .filter(([, on]) => on)
          .map(([name]) => name),
      });
      const bits = [];
      if (r.playlists) bits.push(`${plural(r.playlists, 'new playlist')}`);
      if (r.added) bits.push(`${plural(r.added, 'track')} added to existing playlists`);
      toast(bits.length ? `Imported: ${bits.join(', ')}. A backup was saved first.` : 'Nothing was added');
      close();
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="importer" aria-label="Import a Spotify export" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if p}
    <div class="wrap">
      <header>
        <div>
          {#if step === 'summary'}
            <h2><span class="logo"><Icon name="spotify" /></span>Import a newer Spotify export</h2>
            <p class="sub">From <b>{req.fileName}</b>. Nothing in Playlister is removed or changed: this only adds.</p>
          {:else}
            <h2><span class="logo warn"><Icon name="alert" /></span>Bring back what you removed?</h2>
            <p class="sub">
              You removed these in Playlister, but the Spotify export still has them, so importing would put them back. Tick the ones
              you want back; the rest stay removed.
            </p>
          {/if}
        </div>
        <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        {#if step === 'summary'}
          {#if p.newPlaylists.length}
            <h3>New playlists <span>{fmtCount(p.newPlaylists.length)}</span></h3>
            <ul class="list">
              {#each p.newPlaylists as n, i (i)}
                <li><Icon name="list-plus" /><b>{n.name}</b><small>{plural(n.tracks, 'track')}</small></li>
              {/each}
            </ul>
          {/if}
          {#if p.updates.length}
            <h3>New tracks for playlists you have <span>{fmtCount(p.updates.length)}</span></h3>
            <ul class="list">
              {#each p.updates as u (u.playlistId)}
                <li><Icon name="plus" /><b>{u.name}</b><small>+{plural(u.tracks, 'track')} (added at the end)</small></li>
              {/each}
            </ul>
          {/if}
          {#if !adds}
            <p class="note">Every playlist in this export is already up to date in Playlister.</p>
          {/if}
          {#if hasRemoved}
            <p class="note warn">
              <Icon name="alert" />
              It also has {[
                p.removedBefore.length &&
                  plural(
                    p.removedBefore.reduce((n, r) => n + r.tracks.length, 0),
                    'track',
                  ) + ' you removed from playlists',
                p.deletedPlaylists.length && plural(p.deletedPlaylists.length, 'playlist') + ' you deleted',
              ]
                .filter(Boolean)
                .join(' and ')}. You’ll choose next whether any come back.
            </p>
          {/if}
          {#if p.unchanged}<p class="note">{plural(p.unchanged, 'playlist')} already up to date.</p>{/if}
          {#if p.newTracks}<p class="note">{plural(p.newTracks, 'track')} new to your library.</p>{/if}
          {#if p.synced}<p class="note">{plural(p.synced, 'synced playlist')} left out: Spotify Sync keeps {p.synced === 1 ? 'it' : 'them'} up to date.</p>{/if}
        {:else}
          <div class="tools">
            <button class="btn ghost sm" onclick={() => selectAll(true)}>Select all</button>
            <button class="btn ghost sm" onclick={() => selectAll(false)}>Select none</button>
          </div>
          {#each p.removedBefore as r (r.playlistId)}
            <h3>Removed from <b>{r.name}</b></h3>
            <ul class="list picks">
              {#each r.tracks as t (t.id)}
                <li>
                  <label>
                    <input type="checkbox" bind:checked={readd[`${r.playlistId}|${t.id}`]} />
                    <span class="names"><b>{t.title}</b><small>{[t.artist, t.album].filter(Boolean).join(' · ')}</small></span>
                  </label>
                </li>
              {/each}
            </ul>
          {/each}
          {#if p.deletedPlaylists.length}
            <h3>Playlists you deleted</h3>
            <ul class="list picks">
              {#each p.deletedPlaylists as d, i (i)}
                <li>
                  <label>
                    <input type="checkbox" bind:checked={restore[d.name]} />
                    <span class="names"><b>{d.name}</b><small>{plural(d.tracks, 'track')}</small></span>
                  </label>
                </li>
              {/each}
            </ul>
          {/if}
        {/if}
        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        {#if step === 'removed'}<button class="btn ghost" onclick={() => (step = 'summary')}>Back</button>{/if}
        <span class="grow"></span>
        <button class="btn ghost" onclick={close}>Cancel</button>
        {#if step === 'summary'}
          <button class="btn primary" disabled={busy || (!adds && !hasRemoved)} onclick={next}>
            {hasRemoved ? 'Continue' : busy ? 'Importing…' : 'Import'}
          </button>
        {:else}
          <button class="btn primary" disabled={busy || (!adds && !chosen)} onclick={apply}>
            {busy ? 'Importing…' : chosen ? `Import and bring back ${fmtCount(chosen)}` : 'Import, keep them removed'}
          </button>
        {/if}
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .importer {
    width: min(620px, calc(100vw - 24px));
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
    color: #1ed760;
    font-size: 22px;
  }
  .logo.warn {
    color: var(--warn);
  }
  .sub {
    margin: 6px 0 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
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
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 16px 0 6px;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 600;
  }
  h3 span {
    color: var(--text-3);
    font-weight: 500;
  }
  h3 b {
    color: var(--text);
  }
  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .list li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border-radius: 8px;
    font-size: 13px;
  }
  .list li > :global(svg) {
    flex: none;
    color: var(--text-3);
  }
  .list li b {
    overflow: hidden;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .list li small {
    flex: none;
    margin-left: auto;
    color: var(--text-3);
    font-size: 12px;
  }
  .picks li {
    padding: 0;
  }
  .picks label {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 12px;
    min-width: 0;
    padding: 6px 8px;
    border-radius: 8px;
    cursor: pointer;
  }
  .picks label:hover {
    background: var(--hover);
  }
  .picks input {
    flex: none;
    accent-color: var(--accent);
  }
  .names {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .names small {
    margin: 0 !important;
  }
  .tools {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }
  .note {
    margin: 12px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .note.warn {
    display: flex;
    gap: 8px;
    color: var(--warn);
  }
  .note.warn > :global(svg) {
    flex: none;
    margin-top: 2px;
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
    align-items: center;
    gap: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
    margin-top: 8px;
  }
  .grow {
    flex: 1;
  }
</style>
