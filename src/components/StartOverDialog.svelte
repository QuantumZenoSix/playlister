<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import ExportHelp from './ExportHelp.svelte';
  import StepBar from './StepBar.svelte';
  import SyncPicker from './SyncPicker.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { player } from '../lib/player.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount, fmtDay } from '../lib/util.js';
  import { copies, gb } from '../lib/copies.svelte.js';
  import { chooseSpotifyExport, downloadBackup } from '../lib/actions.js';

  /**
   * Starting over, in steps: what to start again with, setting that up (nothing to, for an empty
   * library), then what goes and what stays, a backup, and the words to type. Nothing is erased
   * before the last step.
   */
  const PHRASE = 'start over';
  const WAYS = [
    { id: 'sync', icon: 'spotify', label: 'Spotify Sync', tag: 'needs Premium', what: 'Your Spotify playlists, kept the same here and on Spotify from now on.' },
    { id: 'spotify', icon: 'file', label: 'A Spotify export', what: 'Every playlist from your Spotify data download, even tracks Spotify has greyed out. Can be synced after.' },
    { id: 'empty', icon: 'plus', label: 'An empty library', what: 'Build your playlists from scratch.' },
  ];

  let dialog = $state();
  let step = $state('way'); // 'way' | 'setup' | 'confirm'
  let bodyEl = $state();
  let mode = $state('spotify');
  let sawSync = $state(false); // (its picker stays in place from then on: going back and forth keeps what's ticked)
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
  const steps = $derived([
    { id: 'way', label: 'Start with' },
    ...(mode === 'empty' ? [] : [{ id: 'setup', label: mode === 'sync' ? 'Choose playlists' : 'Your export' }]),
    { id: 'confirm', label: 'Erase' },
  ]);
  const setUp = $derived(mode === 'empty' || (mode === 'spotify' && Boolean(picked)) || (mode === 'sync' && syncReady));
  const canGoOn = $derived(step === 'way' || (step === 'setup' ? setUp : setUp && typed.trim().toLowerCase() === PHRASE && !busy));
  const count = (n, what) => `${fmtCount(n)} ${what}${n === 1 ? '' : 's'}`;
  const startsWith = $derived(
    mode === 'empty'
      ? 'An empty library'
      : mode === 'sync'
        ? syncChoice.all
          ? `Spotify Sync, with all ${fmtCount(syncChoice.spotifyIds.length)} of your playlists`
          : `Spotify Sync, with ${count(syncChoice.spotifyIds.length, 'playlist')}`
        : picked
          ? `${count(picked.summary.playlists, 'playlist')} and ${count(picked.summary.tracks, 'track')} from your export${thenSync ? ', then synced with Spotify' : ''}`
          : '',
  );

  function goTo(id) {
    step = id;
    if (id === 'setup' && mode === 'sync') sawSync = true;
    error = '';
    bodyEl?.scrollTo(0, 0);
  }
  function next(e) {
    e.preventDefault();
    if (!canGoOn) return;
    if (step === 'confirm') return erase();
    goTo(steps[steps.findIndex((x) => x.id === step) + 1].id);
  }
  const back = () => goTo(steps[steps.findIndex((x) => x.id === step) - 1].id);

  $effect(() => {
    if (!ui.startOver) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      // (Back from Spotify's sign-in: as you were, choosing playlists.)
      const resumed = ui.startOver?.mode === 'sync';
      mode = resumed || store.info.spotifySync?.on ? 'sync' : 'spotify';
      step = resumed ? 'setup' : 'way';
      sawSync = resumed;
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
    if (r) picked = r;
  }

  async function backup() {
    if (await downloadBackup()) backedUp = true;
  }

  async function erase() {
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
            ? `Syncing ${count(syncChoice.spotifyIds.length, 'playlist')} from Spotify: they appear as they come in`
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
    <form onsubmit={next}>
      <header>
        <div class="top">
          <h2>Start over</h2>
          <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
        </div>
        <StepBar {steps} at={step} onpick={goTo} {busy} />
      </header>

      <div class="body" bind:this={bodyEl}>
        {#if step === 'way'}
          <p class="lead">Set your library up again from the beginning. Nothing is erased until the last step.</p>
          <div class="ways" role="radiogroup" aria-label="Start again with">
            {#each WAYS as w (w.id)}
              <label class={['way', { on: mode === w.id }]}>
                <input type="radio" name="mode" value={w.id} bind:group={mode} />
                <span class={['ico', { spotify: w.id !== 'empty' }]}><Icon name={w.icon} /></span>
                <span class="text">
                  <b>{w.label}{#if w.tag}<span class="tag">{w.tag}</span>{/if}</b>
                  <small>{w.what}</small>
                </span>
                <span class="mark"><Icon name="check" /></span>
              </label>
            {/each}
          </div>
        {/if}

        {#if sawSync}
          <div hidden={!(step === 'setup' && mode === 'sync')}>
            <SyncPicker bind:value={syncChoice} bind:ready={syncReady} resume="start-over-sync" />
          </div>
        {/if}

        {#if step === 'setup' && mode === 'spotify'}
          {#if picked}
            <div class="file">
              <span class="ico spotify"><Icon name="check" /></span>
              <span class="text">
                <b>{picked.summary.files.join(', ')}</b>
                <small>
                  {count(picked.summary.playlists, 'playlist')} · {count(picked.summary.tracks, 'track')} ({count(picked.summary.localTracks, 'local file')}){picked.summary.newest
                    ? ` · newest change ${fmtDay(picked.summary.newest)}`
                    : ''}
                </small>
              </span>
              <button type="button" class="btn ghost sm" onclick={choose}>Change…</button>
            </div>
            <div class="opts">
              <label>
                <span class="text">
                  <b>Keep your links</b>
                  <small>Local files and YouTube, Bandcamp and SoundCloud links, for tracks that are in the export too</small>
                </span>
                <input type="checkbox" bind:checked={keepLinks} />
              </label>
              <label>
                <span class="text">
                  <b>Then sync with Spotify <span class="tag">needs Premium</span></b>
                  <small>These playlists stay the same here and on Spotify from now on. You pair them up right after. Best with a recent export.</small>
                </span>
                <input type="checkbox" bind:checked={thenSync} />
              </label>
            </div>
          {:else}
            <button type="button" class="drop" onclick={choose}>
              <Icon name="file" />
              <b>Choose your Spotify export…</b>
              <small>my_spotify_data.zip as it is, or Playlist1.json from it</small>
            </button>
            <ExportHelp />
          {/if}
        {/if}

        {#if step === 'confirm'}
          <dl class="sum">
            <div class="goes">
              <dt><Icon name="trash" />Erased</dt>
              <dd>
                <b>{count(store.lists.length, 'playlist')} and {count(store.tracks.length, 'track')}</b>, with your folders and what you added by hand{#if linked}{mode === 'spotify' && keepLinks
                    ? `. Links and local files of tracks that aren’t in the export go too`
                    : `, and the links and local files set for ${count(linked, 'track')}`}{/if}
              </dd>
            </div>
            <div class="stays">
              <dt><Icon name="lock" />Not touched</dt>
              <dd>Your music files, and your playlists on Spotify</dd>
            </div>
            <div>
              <dt><Icon name="reset" />You start with</dt>
              <dd>{startsWith}</dd>
            </div>
          </dl>

          <div class="opts">
            <div>
              <span class="text">
                <b>Take a backup with you</b>
                <small>One is also saved for you in <code>{store.info.dataDir}/backups/</code>. Restore either in Settings.</small>
              </span>
              <button type="button" class="btn ghost sm" onclick={backup}>
                <Icon name={backedUp ? 'check' : 'download'} />{backedUp ? 'Downloaded' : 'Download'}
              </button>
            </div>
            {#if copied}
              <label>
                <span class="text">
                  <b>Keep local files copied to this computer</b>
                  <small>
                    {count(copied, 'file')}, {gb(copiedBytes)}. Auto-linking local files in the new library uses them first, without copying them
                    from the share again
                  </small>
                </span>
                <input type="checkbox" bind:checked={keepCopies} />
              </label>
            {/if}
          </div>

          <label class="confirm">
            <span>Type <b>{PHRASE}</b> to confirm</span>
            <input class="input" bind:value={typed} disabled={busy} autocomplete="off" autocapitalize="off" spellcheck="false" placeholder={PHRASE} />
          </label>
        {/if}

        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        {#if step === 'way'}
          <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        {:else}
          <button type="button" class="btn ghost" disabled={busy} onclick={back}>Back</button>
        {/if}
        {#if step === 'confirm'}
          <button type="submit" class="btn danger" disabled={!canGoOn}><Icon name="reset" />{busy ? 'Starting over…' : 'Erase and start over'}</button>
        {:else}
          <button type="submit" class="btn primary" disabled={!canGoOn}>Continue</button>
        {/if}
      </footer>
    </form>
  {/if}
</dialog>

<style>
  .start-over {
    width: min(640px, calc(100vw - 24px));
  }
  form {
    display: flex;
    flex-direction: column;
    max-height: calc(var(--room) - 34px);
  }
  header {
    padding: 20px 24px 16px;
    border-bottom: 1px solid var(--border);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 -8px 12px 0;
  }
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .body {
    overflow-y: auto;
    padding: 18px 24px 20px;
  }
  footer {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
  }
  .lead {
    margin: 0 0 14px;
    color: var(--text-2);
    font-size: 13.5px;
    line-height: 1.55;
  }

  .ways {
    display: grid;
    gap: 8px;
  }
  .way {
    position: relative;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px;
    border: 1px solid var(--border-2);
    border-radius: 14px;
    cursor: pointer;
    transition:
      border-color 0.15s,
      background 0.15s;
  }
  .way:hover {
    background: var(--hover);
  }
  .way.on {
    border-color: rgb(139 123 255 / 0.55);
    background: rgb(139 123 255 / 0.08);
  }
  /* (The whole card is the radio button; the mark says which.) */
  .way input {
    position: absolute;
    opacity: 0;
  }
  .way:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .mark {
    display: grid;
    flex: none;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1.5px var(--border-2);
    color: transparent;
    font-size: 12px;
  }
  .way.on .mark {
    background: var(--accent);
    box-shadow: none;
    color: #fff;
  }
  .ico {
    display: grid;
    flex: none;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 11px;
    background: var(--panel-2);
    color: var(--text-2);
    font-size: 18px;
  }
  .ico.spotify {
    background: rgb(30 215 96 / 0.12);
    color: #1ed760;
  }
  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .text b {
    font-size: 13.5px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .text small {
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .tag {
    display: inline-block;
    margin-left: 8px;
    padding: 1px 8px;
    border-radius: 999px;
    background: rgb(255 255 255 / 0.07);
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
  }

  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    width: 100%;
    margin-bottom: 14px;
    padding: 26px 16px;
    border: 1px dashed var(--border-2);
    border-radius: 14px;
    transition:
      border-color 0.15s,
      background 0.15s;
  }
  .drop:hover {
    border-color: rgb(139 123 255 / 0.55);
    background: rgb(139 123 255 / 0.06);
  }
  .drop :global(svg) {
    margin-bottom: 6px;
    color: var(--accent-2);
    font-size: 24px;
  }
  .drop b {
    font-size: 14px;
    font-weight: 600;
  }
  .drop small {
    color: var(--text-3);
    font-size: 12.5px;
  }
  .file {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-bottom: 12px;
    padding: 12px 14px;
    border: 1px solid rgb(95 211 141 / 0.25);
    border-radius: 12px;
    background: rgb(95 211 141 / 0.06);
  }

  .opts {
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  .opts > * {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 12px 14px;
  }
  .opts > * + * {
    border-top: 1px solid var(--border);
  }
  .opts label {
    cursor: pointer;
  }
  .opts label:hover {
    background: var(--hover);
  }
  .opts input {
    flex: none;
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }

  .sum {
    margin: 0 0 12px;
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
    font-size: 13px;
    line-height: 1.5;
  }
  .sum > div {
    display: grid;
    grid-template-columns: 124px minmax(0, 1fr);
    gap: 4px 12px;
    padding: 11px 14px;
  }
  .sum > div + div {
    border-top: 1px solid var(--border);
  }
  dt {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 20px;
    color: var(--text-2);
    font-weight: 600;
  }
  dd {
    margin: 0;
    color: var(--text-2);
  }
  dd b {
    color: var(--text);
    font-weight: 600;
  }
  .goes {
    background: rgb(255 93 108 / 0.08);
  }
  .goes dt {
    color: #ff9aa4;
  }
  .stays dt :global(svg) {
    color: #7fe0a6;
  }

  .confirm {
    display: grid;
    gap: 8px;
    margin-top: 16px;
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
    header {
      padding: 16px 16px 14px;
    }
    .body {
      padding: 14px 16px 16px;
    }
    footer {
      padding: 12px 16px 16px;
    }
    .sum > div {
      grid-template-columns: 1fr;
    }
  }
</style>
