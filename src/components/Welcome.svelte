<script>
  import Icon from './Icon.svelte';
  import ExportHelp from './ExportHelp.svelte';
  import SyncPicker from './SyncPicker.svelte';
  import { store } from '../lib/store.svelte.js';
  import { ui } from '../lib/ui.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount } from '../lib/util.js';
  import { chooseSpotifyExport, forgetResume, openSettings, peekResume, restoreBackup, setUpSpotify } from '../lib/actions.js';

  const keySet = $derived(Boolean(store.info.spotifyApi?.configured));
  const connected = $derived(Boolean(store.info.spotifyUser?.connected));

  let picked = $state.raw(null); // { file, summary }
  let busy = $state('');
  let error = $state('');

  async function choose() {
    const r = await chooseSpotifyExport();
    if (r) picked = r;
  }

  async function setup(body, done) {
    busy = body.source;
    error = '';
    try {
      const r = await store.setup(body);
      location.hash = '#/';
      toast(done(r));
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  // Spotify Sync: choose your Spotify playlists; they're brought in (and kept in sync), the app opens
  // meanwhile, and Home shows how it's going. (Back from Spotify's sign-in page: straight back here.)
  let syncOpen = $state(false);
  let syncChoice = $state({ spotifyIds: [], all: false, privacy: 'private', whenGone: 'folder' });
  let syncReady = $state(false);
  if (peekResume() === 'welcome-sync') {
    syncOpen = true;
    forgetResume();
  }
  const startSync = () =>
    setup({ source: 'sync', ...syncChoice }, () =>
      `Syncing ${fmtCount(syncChoice.spotifyIds.length)} ${syncChoice.spotifyIds.length === 1 ? 'playlist' : 'playlists'} from Spotify: they appear as they come in`,
    );

  // (And then Spotify Sync, if you like: its playlists paired with Spotify's, from the export on.)
  let thenSync = $state(false);
  const importIt = async () => {
    const wanted = thenSync;
    const newest = picked.summary.newest;
    await setup({ source: 'spotify', file: picked.file }, (r) => `Imported ${fmtCount(r.playlists)} playlists and ${fmtCount(r.tracks)} tracks`);
    if (wanted && store.info.initialized) ui.syncSetup = { mode: 'enable', fromExport: { newest } };
  };
  const startEmpty = () => setup({ source: 'empty' }, () => 'Your library is ready. Create a playlist to get going.');

  async function onRestore(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (file) await restoreBackup(file);
  }
</script>

<div class="welcome">
  <div class="card">
    <div class="brand"><span class="logo"><Icon name="wave" /></span>Playlister</div>
    <h1>Bring your music together</h1>
    <p class="lead">
      Playlists that mix Spotify, files on your drive and YouTube. Start from your Spotify library, or from nothing.
    </p>

    <div class="options">
      <section class="option sync">
        <div class="ico spotify"><Icon name="spotify" /></div>
        <div class="sync-text">
          <h2>Sync with Spotify <span class="tag">needs Spotify Premium</span></h2>
          <p>
            Choose your Spotify playlists, or all of them, and they stay the same here and on Spotify: tracks you add or remove on
            either side follow on the other. Tracks Spotify doesn’t have (your files, YouTube videos) stay here, in the same
            playlists. It goes through a Spotify app of your own, set up once.
          </p>
          <p class="aside">
            One thing it can’t do: bring in the tracks Spotify greys out (removed from Spotify), as Spotify doesn’t say what they are.
            Your Spotify export has them: import it (below) and tick <b>Then sync</b> to have both.
          </p>
          {#if syncOpen}
            <SyncPicker bind:value={syncChoice} bind:ready={syncReady} resume="welcome-sync" />
            <div class="row">
              <button class="btn primary" disabled={!syncReady || Boolean(busy)} onclick={startSync}>
                {busy === 'sync'
                  ? 'Starting…'
                  : syncChoice.all
                    ? 'Sync all my playlists'
                    : syncChoice.spotifyIds.length
                      ? `Sync ${fmtCount(syncChoice.spotifyIds.length)} ${syncChoice.spotifyIds.length === 1 ? 'playlist' : 'playlists'}`
                      : 'Choose playlists to sync'}
              </button>
              <button class="btn ghost" disabled={Boolean(busy)} onclick={() => (syncOpen = false)}>Cancel</button>
            </div>
          {:else}
            <button class="btn primary" onclick={() => (syncOpen = true)}><Icon name="spotify" />Choose playlists…</button>
          {/if}
        </div>
      </section>

      <section class="option">
        <div class="ico spotify"><Icon name="file" /></div>
        <h2>Import a Spotify export</h2>
        <p>
          Pick your Spotify data download, <code>my_spotify_data.zip</code>, as it is, or <code>Playlist1.json</code> from its “Spotify
          Account Data” folder if you’ve unzipped it. It’s read once; from then on your playlists live here (no Spotify Premium or app needed).
        </p>
        <ExportHelp />
        {#if picked}
          <div class="summary">
            <Icon name="check" />
            <span>
              <b>{picked.summary.files.join(', ')}</b>
              {fmtCount(picked.summary.playlists)} playlists · {fmtCount(picked.summary.tracks)} tracks ({fmtCount(picked.summary.localTracks)} local files)
            </span>
          </div>
          <label class="then-sync">
            <input type="checkbox" bind:checked={thenSync} />
            <span>
              <b>Then sync these playlists with Spotify</b>
              <small>
                Kept the same here and on Spotify from now on (needs Spotify Premium). The export brings the tracks Spotify greys out,
                which syncing alone can’t; they stay here. Best with a recent export{picked.summary.newest
                  ? `: its newest change is from ${new Date(picked.summary.newest).toLocaleDateString()}`
                  : ''}.
              </small>
            </span>
          </label>
          <div class="row">
            <button class="btn primary" disabled={Boolean(busy)} onclick={importIt}>
              {busy === 'spotify' ? 'Importing…' : `Import ${fmtCount(picked.summary.playlists)} playlists`}
            </button>
            <button class="btn ghost" disabled={Boolean(busy)} onclick={choose}>Change…</button>
          </div>
        {:else}
          <button class="btn primary" onclick={choose} title="my_spotify_data.zip, or Playlist1.json from its “Spotify Account Data” folder">
            <Icon name="file" />Choose your Spotify export…
          </button>
        {/if}
      </section>

      <section class="option">
        <div class="ico"><Icon name="plus" /></div>
        <h2>Start from scratch</h2>
        <p>Create playlists yourself and add tracks from your local music folder or from YouTube links.</p>
        <button class="btn ghost" disabled={Boolean(busy)} onclick={startEmpty}>
          {busy === 'empty' ? 'Setting up…' : 'Start with an empty library'}
        </button>
      </section>
    </div>

    <section class="extra">
      <div class="ico spotify"><Icon name="spotify" /></div>
      <div class="text">
        <h2>Spotify developer app <span class="tag">optional</span></h2>
        <p>
          Spotify playback, imports, covers and lengths work without it. With an app from Spotify’s developer dashboard (free, but it
          needs a Spotify Premium account; a couple of minutes, once; the steps are shown), Playlister can also:
        </p>
        <ul>
          <li><b>Search Spotify</b> without leaving the page, to add tracks or find a track’s Spotify version</li>
          <li><b>Auto-link Spotify</b> for a whole playlist or your library at once (you review the matches)</li>
          <li><b>Add what you’re playing</b> on Spotify to the playlist you’re looking at, in one click</li>
        </ul>
        <p class="small">You can skip this now: it’s in Settings, and Playlister asks the first time you use one of these.</p>
      </div>
      {#if keySet && connected}
        <span class="ready"><Icon name="check" />Spotify is set up</span>
      {:else}
        <button class="btn ghost" onclick={() => setUpSpotify()}>{keySet ? 'Connect your account…' : 'Set up Spotify…'}</button>
      {/if}
    </section>

    {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}

    <div class="foot">
      <button class="link folder" onclick={openSettings} title="Change the local music folder">
        <Icon name="folder" /><span>Local music folder</span><code>{store.info.musicDir}</code>
        {#if !store.info.musicDirFound}<span class="warn">not found</span>{/if}
      </button>
      <label class="link" title="Everything in it, or only its settings and what Playlister had fetched (covers, artists’ pictures, genres, lookups): then set up here">
        <Icon name="upload" />Restore a backup…
        <input type="file" accept=".zip,application/zip" hidden onchange={onRestore} />
      </label>
    </div>
  </div>
</div>

<style>
  .welcome {
    display: grid;
    place-items: center;
    min-height: 100dvh;
    padding: 32px 16px;
    overflow-y: auto;
    background:
      radial-gradient(60% 50% at 20% 0%, rgb(139 123 255 / 0.22), transparent 70%),
      radial-gradient(50% 50% at 90% 10%, rgb(62 197 255 / 0.1), transparent 70%),
      var(--bg);
  }
  .card {
    width: min(860px, 100%);
    /* (Never wider than the screen: a long music folder path is cut short, not the page.) */
    min-width: 0;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 11px;
    font-size: 16.5px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .logo {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: linear-gradient(135deg, #8b7bff, #5a8dff 60%, #3ec5ff);
    color: #fff;
    font-size: 18px;
    box-shadow: 0 8px 24px -8px rgb(139 123 255 / 0.7);
  }
  h1 {
    margin: 36px 0 10px;
    font-size: clamp(32px, 5vw, 52px);
    font-weight: 800;
    letter-spacing: -0.04em;
    line-height: 1.05;
  }
  .lead {
    max-width: 560px;
    margin: 0 0 32px;
    color: var(--text-2);
    font-size: 15px;
    line-height: 1.6;
  }
  .options {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    gap: 16px;
  }
  /* Spotify Sync: across the top, its text (and the picker) beside its icon. */
  .option.sync {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0 18px;
  }
  .option.sync .ico {
    margin: 0;
  }
  .sync-text {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
    min-width: 0;
  }
  .sync-text :global(.picker) {
    width: 100%;
  }
  .option .sync-text p {
    flex: none; /* (not the cards' stretch: its two paragraphs sit together) */
    margin: 0;
  }
  .sync-text h2 {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 2px 0 0;
  }
  .option {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 24px;
    border-radius: 18px;
    border: 1px solid var(--border-2);
    background: rgb(20 20 24 / 0.7);
  }
  .ico {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    margin-bottom: 16px;
    border-radius: 12px;
    background: var(--panel-2);
    color: var(--text-2);
    font-size: 20px;
  }
  .ico.spotify {
    background: rgb(30 215 96 / 0.12);
    color: #1ed760;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .option p {
    flex: 1;
    margin: 0 0 20px;
    color: var(--text-2);
    font-size: 13.5px;
    line-height: 1.6;
  }
  .summary {
    display: flex;
    gap: 10px;
    margin: -6px 0 16px;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(95 211 141 / 0.08);
    box-shadow: inset 0 0 0 1px rgb(95 211 141 / 0.25);
    color: var(--text-2);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .summary :global(svg) {
    flex: none;
    margin-top: 2px;
    color: #5fd38d;
  }
  .summary b {
    display: block;
    color: var(--text);
  }
  .extra {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: start;
    gap: 16px;
    margin-top: 16px;
    padding: 20px 22px;
    border: 1px dashed var(--border-2);
    border-radius: 18px;
  }
  .extra .ico {
    margin: 0;
  }
  .extra h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 2px 0 6px;
    font-size: 15px;
  }
  .tag {
    padding: 1px 8px;
    border-radius: 999px;
    background: rgb(255 255 255 / 0.07);
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
  }
  .extra p,
  .extra ul {
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .extra ul {
    margin: 6px 0;
    padding-left: 18px;
  }
  .extra b {
    color: var(--text);
    font-weight: 600;
  }
  .extra .small {
    color: var(--text-3);
    font-size: 12.5px;
  }
  .extra .btn {
    align-self: center;
  }
  .ready {
    display: flex;
    align-self: center;
    align-items: center;
    gap: 6px;
    color: #7fe0a6;
    font-size: 13px;
    font-weight: 600;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 12px 24px;
    margin-top: 22px;
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--text-3);
    font-size: 13px;
    cursor: pointer;
    transition: color 0.15s;
  }
  .link:hover {
    color: var(--text);
  }
  .folder {
    min-width: 0;
    max-width: 100%;
  }
  .folder span {
    flex: none;
  }
  .folder code {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .warn {
    color: var(--warn);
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

  @media (max-width: 720px) {
    .option.sync {
      grid-template-columns: 1fr;
    }
    .option.sync .ico {
      margin-bottom: 14px;
    }
    .extra {
      grid-template-columns: 1fr;
    }
    .options {
      grid-template-columns: minmax(0, 1fr);
    }
    h1 {
      margin-top: 28px;
    }
  }
  .then-sync {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin: 0 0 12px;
    cursor: pointer;
  }
  .then-sync input {
    margin-top: 3px;
    accent-color: var(--accent);
  }
  .then-sync span {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .then-sync b {
    font-size: 13px;
    font-weight: 600;
  }
  .then-sync small {
    color: var(--text-3);
    font-size: 12px;
    line-height: 1.5;
  }
  .aside {
    color: var(--text-3);
    font-size: 12.5px;
  }
  .aside b {
    color: var(--text-2);
    font-weight: 600;
  }
</style>
