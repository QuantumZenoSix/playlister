<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import SpotifySteps from './SpotifySteps.svelte';
  import { spotifyBlocked } from '../lib/sources.js';
  import { spotifyPlayback, setSpotifyPreviews } from '../lib/player.svelte.js';
  import { ui, pickPath } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount, fmtLeft } from '../lib/util.js';
  import { copies, gb } from '../lib/copies.svelte.js';
  import { auth, loadAuth, setPassword, signOut } from '../lib/auth.svelte.js';
  import {
    connectSpotifyAccount,
    disconnectSpotifyAccount,
    downloadBackup,
    exportTuneMyMusic,
    importSpotifyExport,
    openStartOver,
    restoreBackup,
  } from '../lib/actions.js';

  let dialog = $state();
  let musicDir = $state('');
  let sp = $state({ clientId: '', clientSecret: '' }); // Spotify API (secret is write-only)
  let error = $state('');
  let saving = $state(false);
  let withKey = $state(true); // put the Spotify API key in downloaded backups
  let pw = $state({ current: '', next: '', busy: false, error: '' }); // the password section

  const info = $derived(store.info);
  const lib = $derived(info.library);
  const counts = $derived({
    local: store.tracks.filter((t) => t.local_status === 'ok').length,
    youtube: store.tracks.filter((t) => t.youtube).length,
    blocked: store.tracks.filter(spotifyBlocked).length,
    lengths: store.tracks.filter((t) => Number(t.duration) > 0).length,
  });
  const when = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');

  $effect(() => {
    if (!ui.settings) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      musicDir = store.info.musicDir;
      copies.refresh();
      sp = { clientId: '', clientSecret: '' };
      error = '';
      saving = false;
      pw = { current: '', next: '', busy: false, error: '' };
      loadAuth();
      if (!dialog.open) dialog.showModal();
    });
  });

  const close = () => (ui.settings = false);

  /** Sets, changes or (with '') removes the password. */
  async function savePassword(next) {
    if (next && next.length < 8) return void (pw.error = 'Use at least 8 characters');
    pw.busy = true;
    pw.error = '';
    try {
      await setPassword(pw.current, next);
      toast(next ? (auth.required ? 'Password saved: everyone signs in with it now' : 'Password saved') : 'Password removed: only this computer can open Playlister now');
      pw = { current: '', next: '', busy: false, error: '' };
    } catch (err) {
      pw.error = err.message;
      pw.busy = false;
    }
  }

  async function browseMusic() {
    const p = await pickPath({
      mode: 'dir',
      scope: 'fs',
      show: 'dirs',
      title: 'Choose your local music folder',
      subtitle: 'The folder that holds your Artist / Album folders.',
      start: musicDir.trim() || null,
    });
    if (p) musicDir = p;
  }

  async function onRestore(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (file && (await restoreBackup(file))) close();
  }

  function startOver() {
    close();
    openStartOver();
  }

  async function removeSpotify() {
    try {
      await store.saveSettings({ spotifyApi: null });
      toast('Spotify API disconnected');
    } catch (err) {
      error = err.message;
    }
  }

  async function submit(e) {
    e.preventDefault();
    const changes = {};
    if (musicDir.trim() !== store.info.musicDir) changes.musicDir = musicDir.trim();
    if (sp.clientId.trim() || sp.clientSecret.trim()) {
      changes.spotifyApi = { clientId: sp.clientId.trim(), clientSecret: sp.clientSecret.trim() };
    }
    if (!Object.keys(changes).length) return close();
    saving = true;
    error = '';
    try {
      await store.saveSettings(changes);
      toast(changes.spotifyApi ? 'Saved: Spotify accepted the credentials' : 'Local music folder saved');
      close();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="settings" aria-label="Settings" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.settings}
    <form onsubmit={submit} novalidate>
      <header>
        <h2>Settings</h2>
        <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        <section>
          <h3><Icon name="folder" />Local music folder</h3>
          <div class="line">
            <input class="input mono" bind:value={musicDir} aria-label="Local music folder" spellcheck="false" />
            <button type="button" class="btn ghost sm side" onclick={browseMusic}><Icon name="folder" />Browse</button>
          </div>
          {#if !info.musicDirFound}
            <p class="note warn"><Icon name="alert" />Folder not found.</p>
          {:else}
            <p class="note">
              The folder holding your <b>Artist / Album</b> folders. File pickers start here, and links are saved relative to it,
              so you can move it later.
            </p>
          {/if}
          {#if copies.view}{@render copyInfo(copies.view)}{/if}
        </section>

        <section>
          <h3><Icon name="spotify" />Spotify API <small>optional: search Spotify, auto-link, add what you’re playing</small></h3>
          {#if info.spotifyApi?.configured}
            <p class="note ok">
              <Icon name="check" />Connected (Client ID <code>{info.spotifyApi.clientId}</code>{info.spotifyApi.from === 'env' ? ', from .env' : ''}).
              {#if info.spotifyApi.from !== 'env'}<button type="button" class="linklike" onclick={removeSpotify}>Disconnect</button>{/if}
            </p>
          {/if}
          <div class="pair">
            <input
              class="input mono"
              bind:value={sp.clientId}
              placeholder={info.spotifyApi?.configured ? 'New Client ID (optional)' : 'Client ID'}
              aria-label="Spotify Client ID"
              autocomplete="off"
              spellcheck="false"
            />
            <input
              class="input mono"
              type="password"
              bind:value={sp.clientSecret}
              placeholder={info.spotifyApi?.configured ? 'Client secret (saved)' : 'Client secret'}
              aria-label="Spotify Client secret"
              autocomplete="new-password"
              spellcheck="false"
            />
          </div>
          {#if info.spotifyApi?.configured}
            <div class="account">
              {#if info.spotifyUser?.connected}
                <p class="note ok">
                  <Icon name="check" />Your Spotify account is connected{info.spotifyUser.name ? ` (${info.spotifyUser.name})` : ''}: Add
                  track offers what you're playing.
                  <button type="button" class="linklike" onclick={disconnectSpotifyAccount}>Disconnect</button>
                </p>
              {:else}
                <button type="button" class="btn ghost sm" onclick={connectSpotifyAccount}><Icon name="spotify" />Connect your Spotify account</button>
                <p class="note">
                  Lets <b>Add track</b> offer the song you're playing on Spotify (or played last). Spotify asks you to allow it; Playlister
                  only sees what you play. Spotify sends you back to <code>http://127.0.0.1:{location.port || '80'}/</code>, which must be a
                  Redirect URI in your Spotify app (it is if you followed the steps below).
                </p>
              {/if}
            </div>
          {/if}
          <details class="howto" open={!info.spotifyApi?.configured}>
            <summary><Icon name="help" />How do I get these?</summary>
            <div class="steps"><SpotifySteps action="Save" /></div>
            <p>
              Only used by <b>Auto-link Spotify</b> to search Spotify’s catalog: it can’t see or change your account. Saved in
              <code>{info.dataDir}/settings.json</code> on this computer, never sent to this page, and included in backups (unless you
              untick that below).
            </p>
          </details>
        </section>

        <section>
          <h3><Icon name="wave" />Spotify playback <small>in this browser</small></h3>
          <p class={['note', { ok: spotifyPlayback.at && !spotifyPlayback.previews }]}>
            {#if !spotifyPlayback.at}
              Not known yet: Spotify's player plays full tracks only if you're logged in to Spotify (with Premium) in this browser,
              short previews (30 seconds or less) otherwise. Playlister notices which when a Spotify track plays.
            {:else if spotifyPlayback.previews}
              <Icon name="alert" />Spotify only plays short previews here{spotifyPlayback.manual ? ' (set by hand)' : ''}, so YouTube,
              Bandcamp and local versions play first, and tracks that only have Spotify get YouTube links when you open their playlist.
              For full tracks, log in to Spotify in this browser with a Premium account, then play a track from Spotify (⋯ → Play from).
            {:else}
              <Icon name="check" />Spotify plays full tracks here{spotifyPlayback.manual ? ' (set by hand)' : ''}, so it comes first.
            {/if}
          </p>
          <label class="check">
            <input
              type="checkbox"
              checked={spotifyPlayback.previews}
              onchange={(e) => setSpotifyPreviews(e.currentTarget.checked, { manual: true })}
            />
            Spotify only plays previews here: play other sources first
          </label>
        </section>

        {#if info.initialized}
          <section>
            <h3><Icon name="library" />Library</h3>
            <p class="note">
              {#if lib?.restoredAt}
                Restored from a backup on {when(lib.restoredAt)}.
              {:else if lib?.source === 'spotify'}
                Set up from your Spotify export ({lib.files?.join(', ')}) on {when(lib.at)}.
              {:else if lib?.source === 'empty'}
                Started from scratch on {when(lib.at)}.
              {/if}
              <b>{fmtCount(store.lists.length)}</b> playlists, <b>{fmtCount(store.tracks.length)}</b> tracks:
              <b>{fmtCount(counts.local)}</b> with a local file, <b>{fmtCount(counts.youtube)}</b> with a YouTube link{#if counts.blocked}, <b
                  >{fmtCount(counts.blocked)}</b
                > Spotify won’t play{/if}; <b>{fmtCount(counts.lengths)}</b> with a known length{#if store.fill?.status === 'running'}
                (filling in the rest in the background: {fmtCount(store.fill.done)} of {fmtCount(store.fill.total)} looked up){:else if store.fill?.status === 'waiting'}
                (filling in the rest resumes in a few minutes: Spotify asked to slow down){/if}. Saved in
              <code>{info.dataDir}/</code>.
            </p>
            <div class="buttons lib">
              <button
                type="button"
                class="btn ghost sm"
                onclick={() => {
                  close();
                  importSpotifyExport();
                }}
              >
                <Icon name="spotify" />Import a newer Spotify export…
              </button>
            </div>
            <p class="note">
              Adds playlists and tracks that are new in a fresh export; nothing in Playlister is removed. Tracks you removed from a
              playlist (and playlists you deleted) are only brought back if you say so.
            </p>
          </section>

          <section>
            <h3><Icon name="download" />Backups</h3>
            <div class="buttons">
              <button type="button" class="btn ghost sm" onclick={() => downloadBackup({ includeSecrets: withKey })}>
                <Icon name="download" />Download backup
              </button>
              <label class="btn ghost sm">
                <Icon name="upload" />Restore from backup…
                <input type="file" accept=".zip,application/zip" hidden onchange={onRestore} />
              </label>
            </div>
            {#if info.spotifyApi?.configured && info.spotifyApi.from !== 'env'}
              <label class="check">
                <input type="checkbox" bind:checked={withKey} />
                Include the Spotify API key <small>(uncheck before sharing a backup with someone)</small>
              </label>
            {/if}
            <p class="note">
              A backup is a .zip of everything: playlists, folders, tracks and their links, settings (local music folder, Spotify API
              key), unreviewed auto-link matches, the music-folder scan and this page’s layout. Restore it, even on a fresh install, to
              pick up exactly where you left off. Restoring replaces the current library, which is saved to
              <code>{info.dataDir}/backups/</code> first.
            </p>
          </section>

          <section>
            <h3><Icon name="upload" />Move playlists to another service</h3>
            <div class="buttons">
              <button type="button" class="btn ghost sm" onclick={() => exportTuneMyMusic({ all: true })}>
                <Icon name="download" />Export for TuneMyMusic
              </button>
            </div>
            <p class="note">
              Saves all your playlists in one CSV that
              <a href="https://www.tunemymusic.com/" target="_blank" rel="noopener noreferrer">TuneMyMusic</a> can read: there, choose
              <b>Upload file</b> as the source, pick the file, select the playlists, and send them to Spotify, Apple Music, YouTube Music,
              Tidal, Deezer and more. Songs are matched by title, artist and album. One playlist or folder: its ⋯ menu →
              <b>Export for TuneMyMusic</b>.
            </p>
          </section>

          <section>
            <h3><Icon name="lock" />Password <small>{auth.required ? 'on' : 'off'}</small></h3>
            {#if auth.fromEnv}
              <p class="note top">Set by <code>PLAYLISTER_PASSWORD</code> where Playlister runs: change it there. Everyone signs in with it.</p>
              <div class="buttons"><button type="button" class="btn ghost sm" onclick={signOut}>Sign out</button></div>
            {:else if auth.required}
              <p class="note top">Everyone signs in with it, on this computer too. Changing it signs every other device out.</p>
              <div class="pair">
                <input class="input" type="password" placeholder="Current password" autocomplete="current-password" bind:value={pw.current} aria-label="Current password" />
                <input class="input" type="password" placeholder="New password (8+ characters)" autocomplete="new-password" bind:value={pw.next} aria-label="New password" />
              </div>
              <div class="buttons">
                <button type="button" class="btn ghost sm" disabled={pw.busy || !pw.current || !pw.next} onclick={() => savePassword(pw.next)}>Change password</button>
                <button type="button" class="btn ghost sm danger-text" disabled={pw.busy || !pw.current || (!auth.local && !auth.open)} title={!auth.local && !auth.open ? 'Remove it on the computer Playlister runs on' : ''} onclick={() => savePassword('')}>Remove it</button>
                <span class="grow"></span>
                <button type="button" class="btn ghost sm" onclick={signOut}>Sign out</button>
              </div>
            {:else}
              <p class="note top">
                Off: only this computer can open Playlister{auth.open ? ' (and, with PLAYLISTER_OPEN=1, every device on your network)' : ''}. Set one to open
                it from your phone or another computer (Playlister on a server, or in a container): everyone then signs in with it.
              </p>
              <div class="line">
                <input class="input" type="password" placeholder="New password (8+ characters)" autocomplete="new-password" bind:value={pw.next} aria-label="New password" />
                <button type="button" class="btn ghost sm" disabled={pw.busy || !pw.next} onclick={() => savePassword(pw.next)}>Set password</button>
              </div>
            {/if}
            {#if pw.error}<p class="error" role="alert"><Icon name="alert" />{pw.error}</p>{/if}
          </section>

          <section>
            <h3><Icon name="reset" />Start over</h3>
            <div class="buttons">
              <button type="button" class="btn ghost sm danger-text" onclick={startOver}>Start over…</button>
            </div>
            <p class="note">Erase this library and set it up again from a new Spotify export, or from nothing.</p>
          </section>
        {/if}

        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        <button type="button" class="keys" onclick={() => (close(), (ui.shortcuts = true))}>Keyboard shortcuts <kbd>?</kbd></button>
        <span class="grow"></span>
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button type="submit" class="btn primary" disabled={saving}>Save</button>
      </footer>
    </form>
  {/if}
</dialog>

{#snippet copyInfo(v)}
  <div class="copies">
    {#if v.remote}
      <p class="note">
        <Icon name="wave" />It's on a <b>network share</b> ({v.fs}{v.source ? `, ${v.source}` : ''}), which is slow to read
        from.
        {#if v.mode !== 'off'}
          So Playlister keeps a copy of every file your tracks use on this computer (in <code>{v.folder}/</code>) and plays
          that: it starts instantly, seeks instantly, and plays even when the share isn't there. What you play and look at
          is copied first.
        {:else}
          Copies on this computer are off, so tracks play from the share.
        {/if}
      </p>
    {/if}
    {#if v.mode !== 'off' && v.files && (v.remote || v.mode === 'always')}
      <div class="progress"><i style:width="{Math.round((v.bytes ? v.bytesCopied / v.bytes : v.copied / v.files) * 100)}%"></i></div>
      <p class={['note', { ok: v.status === 'done', warn: v.status === 'full' || v.error }]}>
        {#if v.status === 'done'}
          <Icon name="check" />All {fmtCount(v.files)} files are on this computer ({gb(v.bytes)}).
        {:else}
          {fmtCount(v.copied)} of {fmtCount(v.files)} files copied{v.sizesKnown ? ` (${gb(v.bytesCopied)} of ${gb(v.bytes)})` : ''}{v.status === 'copying' && v.speed
            ? ` · ${gb(v.speed)}/s${v.eta ? ` · about ${fmtLeft(v.eta)} left` : ''}`
            : ''}.
          {#if v.status === 'waiting'}Copying waits while you play from the share.{/if}
          {#if v.status === 'paused'}Paused.{/if}
          {#if v.status === 'full'}<Icon name="alert" />Stopped: not enough room left on this computer{v.free != null ? ` (${gb(v.free)} free)` : ''}.{/if}
          {#if v.error}<br />{v.error}{/if}
        {/if}
      </p>
    {/if}
    {#if v.spares}
    <p class="note">
      {fmtCount(v.spares)} {v.spares === 1 ? 'copy' : 'copies'} ({gb(v.sparesBytes)}) kept from before you started over, not linked to a track
      yet: auto-linking local files uses them first.
      <button type="button" class="linklike" onclick={() => copies.set({ removeSpares: true })}>Remove them</button>
    </p>
  {/if}
  <div class="copy-tools">
      <label class="mode">
        Copies on this computer
        <select class="input" value={v.mode} onchange={(e) => copies.set({ mode: e.currentTarget.value })}>
          <option value="auto">For a network folder{v.remote ? ' (this one is)' : ' (this one isn’t)'}</option>
          <option value="always">Always</option>
          <option value="off">Off</option>
        </select>
      </label>
      {#if v.mode !== 'off' && v.files && v.status !== 'done' && (v.remote || v.mode === 'always')}
        <button type="button" class="btn ghost sm" onclick={() => copies.set({ paused: v.status !== 'paused' })}>
          {v.status === 'paused' ? 'Resume' : 'Pause'}
        </button>
        <button type="button" class="btn ghost sm" title="The file being copied now, and the ones up next" onclick={() => (close(), (ui.copies = true))}
          >What’s copying…</button
        >
      {/if}
      {#if v.copied}
        <button
          type="button"
          class="btn ghost sm"
          title="Deletes the copies (the files on the share stay); they're made again while copies are on"
          onclick={() => copies.set({ remove: true })}>Remove copies ({gb(v.bytesCopied)})</button
        >
      {/if}
    </div>
  </div>
{/snippet}

<style>
  .settings {
    width: min(580px, calc(100vw - 24px));
  }
  form {
    display: flex;
    flex-direction: column;
    max-height: calc(100dvh - 34px);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 20px 16px 4px 24px;
  }
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .body {
    overflow-y: auto;
    padding: 0 24px 12px;
  }
  section {
    padding: 18px 0;
  }
  section + section {
    border-top: 1px solid var(--border);
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-size: 13.5px;
    font-weight: 600;
  }
  h3 :global(svg) {
    color: var(--text-2);
    font-size: 15px;
  }
  .line,
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .line .input {
    flex: 1;
    min-width: 0;
  }
  .pair + .buttons {
    margin-top: 10px;
  }
  .side {
    flex: none;
    width: 92px;
    height: 40px;
  }
  label.btn {
    cursor: pointer;
  }
  .mono {
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 12.5px;
  }
  .note.top {
    margin: 0 0 10px;
  }
  .note {
    margin: 10px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .note b {
    color: var(--text-2);
    font-weight: 600;
  }
  .note :global(svg) {
    display: inline-block;
    margin: 0 5px -2px 0;
  }
  .note a {
    color: var(--accent-2);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .note.warn {
    color: var(--warn);
  }
  .copies {
    display: grid;
    gap: 8px;
    margin-top: 10px;
  }
  .copies .note {
    margin: 0;
  }
  .progress {
    height: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: var(--hover-strong);
  }
  .progress i {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.4s;
  }
  .copy-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .mode {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text-2);
    font-size: 12.5px;
    white-space: nowrap;
  }
  .mode select {
    width: auto;
    height: 30px;
    padding: 0 8px;
    font-size: 12.5px;
  }
  .note.ok {
    color: #7fe0a6;
  }
  h3 {
    flex-wrap: wrap;
    row-gap: 2px;
  }
  h3 small {
    color: var(--text-3);
    font-size: 12px;
    font-weight: 500;
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin-top: 10px;
  }
  .linklike {
    margin-left: 6px;
    color: var(--danger);
    font-size: 12.5px;
  }
  .linklike:hover {
    text-decoration: underline;
  }
  .account {
    margin-top: 12px;
  }
  .account .note {
    margin-top: 8px;
  }
  .buttons.lib {
    margin-top: 12px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
    color: var(--text-2);
    font-size: 13px;
    cursor: pointer;
  }
  .check input {
    accent-color: var(--accent);
  }
  .check small {
    color: var(--text-3);
    font-size: 12px;
  }
  .steps {
    margin: 10px 0 0;
  }
  .howto {
    margin-top: 10px;
    color: var(--text-2);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .howto summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--accent-2);
    font-weight: 600;
    cursor: pointer;
    list-style: none;
  }
  .howto summary::-webkit-details-marker {
    display: none;
  }
  .howto b {
    color: var(--text);
    font-weight: 600;
  }
  .howto p {
    margin: 8px 0 0;
    color: var(--text-3);
  }
  @media (max-width: 560px) {
    .pair {
      grid-template-columns: 1fr;
    }
    /* (Its label above it: a narrow window has no room beside it.) */
    .mode {
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
      width: 100%;
    }
    .mode select {
      width: 100%;
      height: 36px;
    }
    h3 small {
      flex-basis: 100%;
      padding-left: 23px;
    }
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 4px 0 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(255 93 108 / 0.1);
    color: #ff9aa4;
    font-size: 13px;
  }
  footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 16px 24px 20px;
    border-top: 1px solid var(--border);
  }
  .grow {
    flex: 1;
  }
  .keys {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .keys:hover {
    color: var(--text);
  }
  .keys kbd {
    padding: 0 6px;
    border-radius: 5px;
    background: var(--panel-2);
    box-shadow: inset 0 0 0 1px var(--border-2);
    color: var(--text-2);
    font-family: inherit;
    font-size: 11.5px;
  }

  @media (max-width: 560px) {
    .body {
      padding: 0 16px 12px;
    }
    .side {
      width: auto;
      padding: 0 10px;
    }
  }
</style>
