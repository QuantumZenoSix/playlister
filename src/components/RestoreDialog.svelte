<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';

  /**
   * Restoring a backup (ui.restore = { file, resolve }: see restoreBackup): everything in it, or
   * only the settings and what Playlister had fetched (covers, artists' pictures, genres,
   * lookups), for a library you then set up afresh; and whether it was made on this computer,
   * so the waits services asked for apply here too. Resolves to { mode, sameMachine } or null.
   */
  let dialog = $state();
  let mode = $state('all');
  let sameMachine = $state(false);
  let result = null;
  const req = $derived(ui.restore);
  const here = $derived(Boolean(store.info.initialized)); // (a library here, that "everything" replaces)

  $effect(() => {
    if (!ui.restore) return;
    untrack(() => {
      mode = 'all';
      sameMachine = false;
      result = null;
      if (!dialog.open) dialog.showModal();
    });
  });

  function submit(e) {
    e.preventDefault();
    result = { mode, sameMachine };
    dialog.close();
  }
  function onclose() {
    const r = ui.restore;
    ui.restore = null;
    r?.resolve(result);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="restore" aria-label="Restore a backup" {onclose} onclick={(e) => e.target === dialog && dialog.close()}>
  {#if req}
    <form onsubmit={submit}>
      <header>
        <h2>Restore a backup</h2>
        <p class="file"><Icon name="file" />{req.file?.name}</p>
      </header>

      <fieldset>
        <legend>What to restore</legend>
        <label class={['choice', { on: mode === 'all' }]}>
          <input type="radio" name="restore-mode" value="all" bind:group={mode} />
          <span>
            <b>Everything</b>
            <small>
              {here ? 'Replaces your library here with the backup’s: its' : 'Its'} tracks, playlists and folders, plays, settings, and what
              Playlister had fetched (covers, artists’ pictures, genres, lookups).{here ? ' What’s here is backed up first.' : ''}
            </small>
          </span>
        </label>
        <label class={['choice', { on: mode === 'settings' }]}>
          <input type="radio" name="restore-mode" value="settings" bind:group={mode} />
          <span>
            <b>Only settings and what Playlister had fetched</b>
            <small>
              No tracks or playlists{here ? ': your library here stays as it is' : ''}. Your music folder, keys and preferences, with the
              covers, artists’ pictures, genres and lookups Playlister had found{here
                ? ''
                : ', so setting up from a Spotify export or Spotify Sync asks Spotify, YouTube and the others far less'}.
            </small>
          </span>
        </label>
      </fieldset>

      <label class="same">
        <input type="checkbox" bind:checked={sameMachine} />
        <span>
          <b>This is the computer the backup was made on</b>
          <small>
            Then the waits services asked for come back too. When Spotify, YouTube or Bandcamp tell Playlister to slow down, it holds
            off a while (asking again too soon earns a longer wait). Those waits belong to this computer’s connection: leave this off
            anywhere else. Only a recent backup has any.
          </small>
        </span>
      </label>

      <footer>
        <button type="button" class="btn ghost" onclick={() => dialog.close()}>Cancel</button>
        <button type="submit" class={['btn', here && mode === 'all' ? 'danger' : 'primary']}>
          {mode === 'all' ? (here ? 'Replace and restore' : 'Restore') : 'Restore settings'}
        </button>
      </footer>
    </form>
  {/if}
</dialog>

<style>
  dialog {
    width: min(560px, calc(100vw - 24px));
    max-height: calc(100dvh - 24px);
    padding: 0;
    border: 1px solid var(--border-2);
    border-radius: 18px;
    background: var(--panel);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.6);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 14px;
    max-height: calc(100dvh - 24px);
    padding: 22px 24px 20px;
    overflow-y: auto; /* (a phone: it scrolls, its buttons at the end) */
  }
  @media (max-width: 560px) {
    form {
      padding: 18px 16px 16px;
    }
    .choice,
    .same {
      padding: 10px 12px;
    }
  }
  header h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .file {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 6px 0 0;
    overflow: hidden;
    color: var(--text-3);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  fieldset {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 8px;
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 600;
  }
  .choice,
  .same {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: 12px;
    cursor: pointer;
  }
  .choice.on {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }
  .choice input,
  .same input {
    margin-top: 3px;
    accent-color: var(--accent);
  }
  .choice span,
  .same span {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  b {
    font-size: 13.5px;
    font-weight: 600;
  }
  small {
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.55;
  }
  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
</style>
