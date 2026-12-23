<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui, pickPath } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount } from '../lib/util.js';
  import { downloadBackup, openStartOver, restoreBackup } from '../lib/actions.js';

  let dialog = $state();
  let musicDir = $state('');
  let error = $state('');
  let saving = $state(false);

  const info = $derived(store.info);
  const lib = $derived(info.library);
  const counts = $derived({
    local: store.tracks.filter((t) => t.local_status === 'ok').length,
    youtube: store.tracks.filter((t) => t.youtube).length,
  });
  const when = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');

  $effect(() => {
    if (!ui.settings) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      musicDir = store.info.musicDir;
      error = '';
      saving = false;
      if (!dialog.open) dialog.showModal();
    });
  });

  const close = () => (ui.settings = false);

  async function browseMusic() {
    const p = await pickPath({
      mode: 'dir',
      scope: 'fs',
      show: 'dirs',
      title: 'Choose your music folder',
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

  async function submit(e) {
    e.preventDefault();
    if (musicDir.trim() === store.info.musicDir) return close();
    saving = true;
    error = '';
    try {
      await store.saveSettings({ musicDir: musicDir.trim() });
      toast('Music folder saved');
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
          <h3><Icon name="folder" />Music folder</h3>
          <div class="line">
            <input class="input mono" bind:value={musicDir} aria-label="Music folder" spellcheck="false" />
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
              <b>{fmtCount(counts.local)}</b> with a local file, <b>{fmtCount(counts.youtube)}</b> with a YouTube link. Saved in
              <code>{info.dataDir}/</code>.
            </p>
          </section>

          <section>
            <h3><Icon name="download" />Backups</h3>
            <div class="buttons">
              <button type="button" class="btn ghost sm" onclick={downloadBackup}><Icon name="download" />Download backup</button>
              <label class="btn ghost sm">
                <Icon name="upload" />Restore from backup…
                <input type="file" accept=".zip,application/zip" hidden onchange={onRestore} />
              </label>
            </div>
            <p class="note">
              A backup is a .zip of your playlists, tracks and links. Restoring replaces the current library, which is saved to
              <code>{info.dataDir}/backups/</code> first.
            </p>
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
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button type="submit" class="btn primary" disabled={saving}>Save</button>
      </footer>
    </form>
  {/if}
</dialog>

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
  .note.warn {
    color: var(--warn);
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
    justify-content: flex-end;
    gap: 8px;
    padding: 16px 24px 20px;
    border-top: 1px solid var(--border);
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
