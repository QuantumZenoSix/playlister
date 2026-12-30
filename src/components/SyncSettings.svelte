<script>
  import Icon from './Icon.svelte';
  import { api } from '../lib/api.js';
  import { store } from '../lib/store.svelte.js';
  import { ui, ask } from '../lib/ui.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtAgo, fmtCount, playlistHref } from '../lib/util.js';

  /**
   * Settings → Spotify Sync (server/spotifysync.js): on or off, sync all or chosen playlists, how
   * playlists made on Spotify start, the synced playlists, and when it's paused, why. Turning it on
   * for a library you have, back on, or adding playlists: SyncSetupDialog.
   */
  const sync = $derived(store.info.spotifySync ?? null);
  const synced = $derived(Object.entries(sync?.playlists ?? {}).map(([id, x]) => ({ id, ...x, name: store.listById.get(id)?.name ?? '(deleted)' })));
  let busy = $state('');
  let error = $state('');

  async function put(body, done) {
    busy = Object.keys(body)[0];
    error = '';
    try {
      await api('/sync', { method: 'PUT', body });
      await store.refresh();
      if (done) toast(done);
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  async function now() {
    busy = 'now';
    error = '';
    try {
      const v = await api('/sync/now', { method: 'POST', body: {} });
      await store.refresh();
      toast(v.paused ? `Still paused: ${v.paused.message}` : 'Synced');
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  async function turnOff() {
    const ok = await ask({
      title: 'Turn Spotify Sync off?',
      message:
        'Your playlists stay as they are, here and on Spotify, and stop following each other. Turned back on, each is merged both ways (nothing removed), and you see what changes first.',
      confirm: 'Turn off',
    });
    if (ok) put({ on: false }, 'Spotify Sync is off');
  }

  async function drop(p) {
    const ok = await ask({
      title: `Stop syncing “${p.name}”?`,
      message: 'It stays here and on Spotify as it is; changes on one side don’t reach the other any more.',
      confirm: 'Stop syncing',
    });
    if (!ok) return;
    try {
      await api('/sync/drop', { method: 'POST', body: { playlistId: p.id } });
      await store.refresh();
    } catch (err) {
      error = err.message;
    }
  }
</script>

{#if !sync?.on && !synced.length}
  <p class="note top">
    Keeps playlists the same here and on Spotify, both ways: tracks you add or remove on either side follow on the other, and the
    order too. Tracks Spotify doesn’t have (your files, YouTube videos…) stay here, in the same playlists. It needs your Spotify
    account connected (above), and checks Spotify every five minutes while Playlister runs.
  </p>
  <div class="buttons">
    <button type="button" class="btn ghost sm" onclick={() => (ui.syncSetup = { mode: 'enable' })}><Icon name="spotify" />Turn on sync…</button>
  </div>
{:else if !sync?.on}
  <p class="note top">
    Off: {fmtCount(synced.length)} {synced.length === 1 ? 'playlist was' : 'playlists were'} synced, and stay as they are. Turned back on, each
    is merged both ways (what either side got meanwhile reaches the other; nothing is removed), and you see what changes first.
  </p>
  <div class="buttons">
    <button type="button" class="btn ghost sm" onclick={() => (ui.syncSetup = { mode: 'again' })}><Icon name="spotify" />Turn back on…</button>
  </div>
{:else}
  {#if sync.paused}
    <div class="callout warn">
      <Icon name="alert" />
      <p><b>Paused</b> since {fmtAgo(sync.paused.since)}: {sync.paused.message}. Nothing changes on either side meanwhile; it tries again by itself.</p>
      <button type="button" class="btn ghost sm" disabled={busy === 'now'} onclick={now}>Try now</button>
      {#if sync.paused.kind === 'account'}
        <button type="button" class="btn ghost sm" onclick={() => (ui.syncSetup = { mode: 'enable' })}>Sync with this account instead…</button>
      {/if}
    </div>
  {/if}
  {#if sync.job?.status === 'running'}
    <p class="note top"><Icon name="spotify" />Bringing playlists in from Spotify: {sync.job.done} of {sync.job.total}{sync.job.current ? ` · ${sync.job.current}` : ''}…</p>
  {/if}
  <div class="rows">
    <label class="check row">
      <span class="row-text">
        <span class="row-title">Sync all playlists</span>
        <small>Playlists you make later, on Spotify or here, are synced too. Off: only those you choose (new ones on Spotify are offered on Home).</small>
      </span>
      <input type="checkbox" role="switch" class="switch" checked={sync.mode === 'all'} disabled={busy === 'mode'} onchange={(e) => put({ mode: e.currentTarget.checked ? 'all' : 'chosen' })} />
    </label>
    <div class="row">
      <span class="row-text">
        <span class="row-title">Playlists made on Spotify</span>
        <small>When Playlister makes one there (one you made here, with sync all)</small>
      </span>
      <select class="input" value={sync.privacy} disabled={busy === 'privacy'} onchange={(e) => put({ privacy: e.currentTarget.value })} aria-label="Playlists made on Spotify are">
        <option value="private">Private</option>
        <option value="public">Public</option>
      </select>
    </div>
    <div class="row">
      <span class="row-text">
        <span class="row-title">Deleted on Spotify</span>
        <small>A synced playlist you delete on Spotify, here. Several at once aren’t deleted here without your OK.</small>
      </span>
      <select class="input" value={sync.whenGone ?? 'folder'} disabled={busy === 'whenGone'} onchange={(e) => put({ whenGone: e.currentTarget.value })} aria-label="Synced playlists deleted on Spotify, here">
        <option value="folder">Move to “Deleted in Spotify”</option>
        <option value="delete">Delete here too</option>
        <option value="keep">Keep as they are</option>
      </select>
    </div>
  </div>
  {#if synced.length}
    <ul class="synced" aria-label="Synced playlists">
      {#each synced as p (p.id)}
        <li>
          <a class="title" href={playlistHref(p.id)} title={p.name} onclick={() => (ui.settings = false)}>{p.name}</a>
          <span class="sub">
            {#if p.held}<span class="warn">waiting for your OK (Home)</span> ·{/if}
            {#if p.error}<span class="warn">{p.error}</span> ·{/if}
            {fmtCount(p.tracks)} on Spotify{p.syncedAt ? ` · synced ${fmtAgo(p.syncedAt)}` : ''}
          </span>
          <button type="button" class="icon-btn sm" title="Stop syncing" aria-label="Stop syncing {p.name}" onclick={() => drop(p)}><Icon name="x" /></button>
        </li>
      {/each}
    </ul>
  {/if}
  <div class="buttons">
    <button type="button" class="btn ghost sm" onclick={() => (ui.syncSetup = { mode: 'add' })}><Icon name="plus" />Add playlists…</button>
    <button type="button" class="btn ghost sm" disabled={busy === 'now'} onclick={now}><Icon name="reset" />{busy === 'now' ? 'Syncing…' : 'Sync now'}</button>
    <button type="button" class="btn ghost sm danger-text" disabled={busy === 'on'} onclick={turnOff}>Turn off</button>
  </div>
{/if}
{#if error}<p class="note err" role="alert"><Icon name="alert" />{error}</p>{/if}

<style>
  .note {
    margin: 10px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .note.top {
    margin: 0 0 10px;
  }
  .note :global(svg) {
    display: inline-block;
    margin: 0 5px -2px 0;
  }
  .note.err {
    color: var(--danger);
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
  .callout {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 10px 12px;
    margin-bottom: 12px;
    padding: 12px 14px;
    border: 1px solid color-mix(in srgb, var(--warn) 28%, transparent);
    border-radius: 12px;
    background: color-mix(in srgb, var(--warn) 8%, transparent);
    color: var(--warn);
  }
  .callout > :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .callout p {
    flex: 1 1 calc(100% - 30px); /* (the whole width: its buttons go below it, under the text) */
    min-width: 0;
    margin: 0;
    color: color-mix(in srgb, var(--warn) 70%, var(--text));
    font-size: 12.5px;
    line-height: 1.55;
  }
  .callout > button:first-of-type {
    margin-left: 28px;
  }
  .rows {
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  .rows > :global(* + *) {
    border-top: 1px solid var(--border);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 12px 14px;
    margin: 0;
    cursor: default;
  }
  .check.row {
    align-items: flex-start;
    cursor: pointer;
  }
  .check.row:hover {
    background: var(--hover);
  }
  .row-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .row-title {
    color: var(--text);
    font-size: 13.5px;
    font-weight: 600;
  }
  .row-text small {
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .row select {
    width: auto;
    height: 32px;
    padding: 0 8px;
    font-size: 12.5px;
  }
  .switch {
    position: relative;
    flex: none;
    width: 36px;
    height: 20px;
    margin: 1px 0 0;
    border-radius: 99px;
    background: var(--hover-strong);
    box-shadow: inset 0 0 0 1px var(--border-2);
    cursor: pointer;
    appearance: none;
    transition: background 0.15s;
  }
  .switch::after {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--text-2);
    content: '';
    transition:
      transform 0.15s,
      background 0.15s;
  }
  .switch:checked {
    background: var(--accent);
    box-shadow: none;
  }
  .switch:checked::after {
    background: #fff;
    transform: translateX(16px);
  }
  .switch:disabled {
    cursor: default;
    opacity: 0.5;
  }
  /* (Bordered rows, as the settings above them.) */
  .synced {
    display: flex;
    flex-direction: column;
    margin: 12px 0 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 12px;
    list-style: none;
    overflow: hidden;
  }
  .synced li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 6px;
    padding: 8px 6px 8px 14px;
  }
  .synced li + li {
    border-top: 1px solid var(--border);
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
    grid-row: 2;
    color: var(--text-3);
    font-size: 12px;
  }
  .synced .icon-btn {
    grid-row: 1 / 3;
    grid-column: 2;
  }
  .warn {
    color: var(--warn);
  }
</style>
