<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import ExportHelp from './ExportHelp.svelte';
  import SyncPicker from './SyncPicker.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { player } from '../lib/player.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount } from '../lib/util.js';
  import { copies, gb } from '../lib/copies.svelte.js';
  import { chooseSpotifyExport, downloadBackup } from '../lib/actions.js';

  const PHRASE = 'start over';

  let dialog = $state();
  let mode = $state('spotify');
  let picked = $state.raw(null); // { file, summary }
  let keepLinks = $state(false);
  let thenSync = $state(false); // (an export: then Spotify Sync, its playlists paired with Spotify's)
  let keepCopies = $state(true); // the local files already copied to this computer (a network music folder)
  // Copies on this computer (linked now, or kept from an earlier Start over).
  const copied = $derived(copies.view ? copies.view.copied + (copies.view.spares ?? 0) : 0);
  const copiedBytes = $derived(copies.view ? copies.view.bytesCopied + (copies.view.sparesBytes ?? 0) : 0);
  let syncChoice = $state({ spotifyIds: [], all: false, privacy: 'private', whenGone: 'folder' }); // Spotify Sync's (SyncPicker)
  let syncReady = $state(false);
  let typed = $state('');
  let backedUp = $state(false);
  let busy = $state(false);
  let error = $state('');

  const linked = $derived(store.tracks.filter((t) => t.local || t.youtube || t.bandcamp || t.soundcloud).length);
  const ready = $derived(
    (mode === 'empty' || (mode === 'spotify' && picked) || (mode === 'sync' && syncReady)) && typed.trim().toLowerCase() === PHRASE && !busy,
  );

  $effect(() => {
    if (!ui.startOver) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      mode = ui.startOver?.mode === 'sync' ? 'sync' : 'spotify'; // (back from Spotify's sign-in: as you were)
      picked = null;
      keepLinks = false;
      thenSync = false;
      keepCopies = true;
      copies.refresh();
      typed = '';
      backedUp = false;
      busy = false;
      error = '';
      if (!dialog.open) dialog.showModal();
    });
  });

  const close = () => (ui.startOver = false);

  async function choose() {
    const r = await chooseSpotifyExport();
    if (r) {
      picked = r;
      mode = 'spotify';
    }
  }

  async function backup() {
    if (await downloadBackup()) backedUp = true;
  }

  async function submit(e) {
    e.preventDefault();
    if (!ready) return;
    busy = true;
    error = '';
    try {
      const r = await store.setup(
        mode === 'spotify'
          ? { source: 'spotify', file: picked.file, keepLinks, keepCopies: keepCopies && copied > 0, reset: true }
          : mode === 'sync'
            ? { source: 'sync', ...syncChoice, keepCopies: keepCopies && copied > 0, reset: true }
            : { source: 'empty', keepCopies: keepCopies && copied > 0, reset: true },
      );
      player.close();
      location.hash = '#/';
      toast(
        mode === 'spotify'
          ? `Imported ${fmtCount(r.playlists)} playlists${r.kept ? `, kept links for ${fmtCount(r.kept)} tracks` : ''}`
          : mode === 'sync'
            ? `Syncing ${fmtCount(syncChoice.spotifyIds.length)} playlists from Spotify: they appear as they come in`
            : 'Started over with an empty library',
      );
      const syncAfter = mode === 'spotify' && thenSync ? { mode: 'enable', fromExport: { newest: picked.summary.newest } } : null;
      close();
      if (syncAfter) ui.syncSetup = syncAfter;
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="start-over" aria-label="Start over" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.startOver}
    <form onsubmit={submit}>
      <header>
        <h2>Start over</h2>
        <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        <div class="warning">
          <Icon name="alert" />
          <p>
            This erases <b>all {fmtCount(store.lists.length)} playlists and {fmtCount(store.tracks.length)} tracks</b> in
            Playlister and its folders, including the local files and YouTube/Bandcamp/SoundCloud links of {fmtCount(linked)} tracks and everything you added by hand.
            Your music files and your Spotify account aren’t touched.
          </p>
        </div>

        <h3><span class="num">1</span>Back up what you have</h3>
        <div class="step">
          <button type="button" class="btn ghost sm" onclick={backup}>
            <Icon name={backedUp ? 'check' : 'download'} />{backedUp ? 'Backup downloaded' : 'Download backup (.zip)'}
          </button>
          <p class="note">
            You can restore it later from Settings. A copy is also saved automatically to <code>{store.info.dataDir}/backups/</code>.
          </p>
        </div>

        <h3><span class="num">2</span>Start again with</h3>
        <div class="step choices">
          <label class={['choice', { on: mode === 'sync' }]}>
            <input type="radio" name="mode" value="sync" bind:group={mode} />
            <span class="text"
              ><b>Spotify Sync</b><small>Your Spotify playlists, kept the same here and on Spotify (needs Spotify Premium)</small></span
            >
          </label>
          {#if mode === 'sync'}
            <div class="sync-pick"><SyncPicker bind:value={syncChoice} bind:ready={syncReady} resume="start-over-sync" /></div>
          {/if}
          <label class={['choice', { on: mode === 'spotify' }]}>
            <input type="radio" name="mode" value="spotify" bind:group={mode} />
            <span class="text">
              <b>A Spotify export</b>
              {#if picked}
                <small>
                  {picked.summary.files.join(', ')}: {fmtCount(picked.summary.playlists)} playlists, {fmtCount(picked.summary.tracks)} tracks
                  ({fmtCount(picked.summary.localTracks)} local files)
                </small>
              {:else}
                <small>my_spotify_data.zip, or Playlist1.json from it</small>
              {/if}
            </span>
            <button type="button" class="btn ghost sm" onclick={choose}>{picked ? 'Change…' : 'Choose…'}</button>
          </label>
          {#if mode === 'spotify'}
            <ExportHelp />
            <label class="keep">
              <input type="checkbox" bind:checked={keepLinks} />
              Keep local files and YouTube/Bandcamp/SoundCloud links for tracks that are in the new export
            </label>
            <label class="keep">
              <input type="checkbox" bind:checked={thenSync} />
              <span>
                Then sync these playlists with Spotify (needs Spotify Premium): kept the same here and on Spotify from now on. The export
                brings the tracks Spotify greys out, which syncing alone can’t; they stay here. Best with a recent export{picked?.summary.newest
                  ? ` (its newest change: ${new Date(picked.summary.newest).toLocaleDateString()})`
                  : ''}.
              </span>
            </label>
          {/if}
          <label class={['choice', { on: mode === 'empty' }]}>
            <input type="radio" name="mode" value="empty" bind:group={mode} />
            <span class="text"><b>An empty library</b><small>Build playlists from scratch</small></span>
          </label>
        </div>
        {#if copied}
          <label class="keep copies">
            <input type="checkbox" bind:checked={keepCopies} />
            <span>
              Keep the {fmtCount(copied)} local {copied === 1 ? 'file' : 'files'} already copied to this computer ({gb(copiedBytes)}):
              when you auto-link local files in the new library, these are used first, and play straight away, without copying
              them from the share again
            </span>
          </label>
        {/if}

        <h3><span class="num">3</span>Confirm</h3>
        <div class="step">
          <label class="confirm">
            <span>Type <b>{PHRASE}</b> to confirm</span>
            <input class="input" bind:value={typed} autocomplete="off" spellcheck="false" placeholder={PHRASE} />
          </label>
        </div>

        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button type="submit" class="btn danger" disabled={!ready}>
          <Icon name="reset" />{busy ? 'Starting over…' : 'Erase and start over'}
        </button>
      </footer>
    </form>
  {/if}
</dialog>

<style>
  .sync-pick {
    margin: 2px 0 6px 30px;
  }
  @media (max-width: 560px) {
    .sync-pick {
      margin-left: 0;
    }
  }
  .start-over {
    width: min(600px, calc(100vw - 24px));
  }
  form {
    display: flex;
    flex-direction: column;
    max-height: calc(var(--room) - 34px);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 20px 16px 6px 24px;
  }
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .body {
    overflow-y: auto;
    padding: 8px 24px 12px;
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 16px 24px 20px;
    border-top: 1px solid var(--border);
  }

  .warning {
    display: flex;
    gap: 12px;
    padding: 12px 14px;
    border-radius: 12px;
    background: rgb(255 93 108 / 0.09);
    box-shadow: inset 0 0 0 1px rgb(255 93 108 / 0.25);
    color: #ffc2c8;
    font-size: 13px;
    line-height: 1.55;
  }
  .warning :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--danger);
    font-size: 16px;
  }
  .warning p {
    margin: 0;
  }
  .warning b {
    color: #fff;
  }

  h3 {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 22px 0 10px;
    font-size: 14px;
    font-weight: 600;
  }
  .num {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--panel-2);
    color: var(--text-2);
    font-size: 12px;
  }
  .step {
    padding-left: 32px;
  }
  .note {
    margin: 8px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.55;
  }

  .choices {
    display: grid;
    gap: 8px;
  }
  .choice {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid var(--border-2);
    cursor: pointer;
    transition:
      border-color 0.15s,
      background 0.15s;
  }
  .choice.on {
    border-color: rgb(139 123 255 / 0.55);
    background: rgb(139 123 255 / 0.08);
  }
  .choice input,
  .keep input {
    accent-color: var(--accent);
  }
  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .text b {
    font-size: 13.5px;
    font-weight: 600;
  }
  .text small {
    color: var(--text-3);
    font-size: 12px;
    line-height: 1.5;
  }
  /* For either choice: keep the copies of local files made on this computer. */
  .keep.copies {
    align-items: flex-start;
    margin: 12px 0 4px 30px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
  }
  .keep.copies input {
    margin-top: 2px;
  }
  .keep {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 4px 14px;
    color: var(--text-2);
    font-size: 12.5px;
    cursor: pointer;
  }
  .confirm {
    display: grid;
    gap: 8px;
    color: var(--text-2);
    font-size: 13px;
  }
  .confirm b {
    color: var(--text);
  }

  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 16px 0 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(255 93 108 / 0.1);
    color: #ff9aa4;
    font-size: 13px;
  }

  @media (max-width: 560px) {
    .body {
      padding: 8px 16px 12px;
    }
    .step {
      padding-left: 0;
    }
  }
</style>
