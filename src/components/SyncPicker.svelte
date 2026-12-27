<script>
  import Icon from './Icon.svelte';
  import { api } from '../lib/api.js';
  import { store } from '../lib/store.svelte.js';
  import { fmtCount } from '../lib/util.js';
  import { connectSpotifyAccount, rememberResume, setUpSpotify } from '../lib/actions.js';

  /**
   * Choosing Spotify playlists to sync (server/spotifysync.js), for the welcome screen, Start over
   * and Settings. First what Spotify Sync needs (your Spotify app's key, your account connected
   * and allowing it), then your playlists: tick some, or all ("sync all": new ones follow, on both
   * sides). Playlists someone else made can't be synced: Spotify only lets Playlister read yours.
   *
   * value (bindable): { spotifyIds, all, privacy, whenGone }; ready (bindable): something is chosen.
   * `resume`: remembered across Spotify's sign-in page, to come back here (see Welcome).
   * `exclude`: don't list those already synced (adding more). `needsOnly`: only what Spotify Sync
   * needs (set up, it shows nothing; `set` (bindable) says so).
   */
  let {
    value = $bindable({ spotifyIds: [], all: false, privacy: 'private', whenGone: 'folder' }),
    ready = $bindable(false),
    set = $bindable(false),
    resume = '',
    exclude = false,
    needsOnly = false,
  } = $props();

  const keySet = $derived(Boolean(store.info.spotifyApi?.configured));
  const connected = $derived(Boolean(store.info.spotifyUser?.connected));
  const allowed = $derived(Boolean(store.info.spotifyUser?.canSync));

  let choices = $state(null); // [{ id, name, total, mine, ownerName, art, synced }]
  let error = $state('');
  let picked = $state(new Set());
  let all = $state(false);
  let privacy = $state('private');
  let whenGone = $state('folder');

  const mine = $derived((choices ?? []).filter((p) => p.mine && !(exclude && p.synced)));
  const others = $derived((choices ?? []).filter((p) => !p.mine));

  async function load() {
    error = '';
    try {
      choices = (await api('/sync/choices')).playlists;
    } catch (err) {
      error = err.message;
    }
  }
  $effect(() => {
    set = keySet && connected && allowed;
    if (set && !needsOnly && !choices && !error) load();
  });

  $effect(() => {
    const ids = all ? mine.map((p) => p.id) : mine.filter((p) => picked.has(p.id)).map((p) => p.id);
    value = { spotifyIds: ids, all: all && !exclude, privacy, whenGone };
    ready = ids.length > 0;
  });

  function toggle(id) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    picked = next;
    if (all && !next.has(id)) all = false;
  }
  function toggleAll(on) {
    all = on;
    picked = on ? new Set(mine.map((p) => p.id)) : new Set();
  }

  function connect() {
    if (resume) rememberResume(resume);
    connectSpotifyAccount();
  }
</script>

<div class="picker">
  {#if !keySet || !connected || !allowed}
    <ol class="needs">
      <li class={{ done: keySet }}>
        <span class="tick"><Icon name={keySet ? 'check' : 'spotify'} /></span>
        <span class="what">
          <b>Your Spotify app</b>
          <small>Spotify Sync goes through a Spotify app of your own: free, a couple of minutes, once. Its owner needs Spotify Premium.</small>
        </span>
        {#if !keySet}<button type="button" class="btn ghost sm" onclick={() => setUpSpotify('key')}>Set up…</button>{/if}
      </li>
      <li class={{ done: connected && allowed, off: !keySet }}>
        <span class="tick"><Icon name={connected && allowed ? 'check' : 'link'} /></span>
        <span class="what">
          <b>Your Spotify account</b>
          <small
            >{connected && !allowed
              ? 'Connected before Playlister could sync: connect again, and Spotify asks you to let it read and change your playlists.'
              : 'Connected on Spotify’s own page, where you let Playlister read and change your playlists (only those you sync).'}</small
          >
        </span>
        {#if keySet && !(connected && allowed)}
          <button type="button" class="btn ghost sm" onclick={connect}>{connected ? 'Connect again…' : 'Connect…'}</button>
        {/if}
      </li>
    </ol>
  {:else if needsOnly}
    <!-- (set up: nothing to show) -->
  {:else if error}
    <p class="error" role="alert"><Icon name="alert" />{error} <button type="button" class="linklike" onclick={load}>Try again</button></p>
  {:else if !choices}
    <p class="loading">Looking at your Spotify playlists…</p>
  {:else}
    {#if mine.length}
      {#if !exclude}
        <label class="all">
          <input type="checkbox" checked={all} onchange={(e) => toggleAll(e.currentTarget.checked)} />
          <span>
            <b>All {fmtCount(mine.length)} of your playlists</b>
            <small>Sync all: playlists you make later, on Spotify or here, are synced too</small>
          </span>
        </label>
      {/if}
      <ul class="list" aria-label="Your Spotify playlists">
        {#each mine as p (p.id)}
          <li>
            <label>
              <input type="checkbox" checked={all || picked.has(p.id)} disabled={all} onchange={() => toggle(p.id)} />
              {#if p.art}<img src={p.art} alt="" loading="lazy" referrerpolicy="no-referrer" />{:else}<span class="ph"><Icon name="note" /></span>{/if}
              <span class="name">{p.name}</span>
              <span class="n">{fmtCount(p.total)} {p.total === 1 ? 'track' : 'tracks'}</span>
            </label>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="loading">{exclude ? 'Every playlist of yours on Spotify is synced already.' : 'You have no playlists of your own on Spotify yet.'}</p>
    {/if}
    {#if others.length && !exclude}
      <p class="fine">
        <Icon name="lock" />Not listed: {fmtCount(others.length)} {others.length === 1 ? 'playlist' : 'playlists'} you follow that someone else made
        ({others
          .slice(0, 3)
          .map((p) => p.name)
          .join(', ')}{others.length > 3 ? '…' : ''}). Spotify only lets Playlister read playlists you made or collaborate on: copy one into a playlist
        of yours on Spotify to sync it, or bring it in with a Spotify export.
      </p>
    {/if}
    {#if !exclude}
      <div class="privacy">
        <span>Playlists Playlister makes on Spotify (ones you make here, with sync all):</span>
        <label><input type="radio" name="privacy" value="private" bind:group={privacy} />Private</label>
        <label><input type="radio" name="privacy" value="public" bind:group={privacy} />Public</label>
      </div>
      <label class="privacy">
        <span>Synced playlists you delete on Spotify:</span>
        <select class="input" bind:value={whenGone}>
          <option value="folder">move to a “Deleted in Spotify” folder here</option>
          <option value="delete">delete here too</option>
          <option value="keep">stay here as they are</option>
        </select>
      </label>
    {/if}
    <p class="fine">Liked Songs aren’t synced, only playlists.</p>
  {/if}
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: 10px;
    text-align: left;
  }
  .needs {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 12px;
    list-style: none;
    overflow: hidden;
  }
  .needs li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
  }
  .needs li + li {
    border-top: 1px solid var(--border);
  }
  .needs li.off {
    opacity: 0.55;
  }
  .tick {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: rgb(30 215 96 / 0.12);
    color: #1ed760;
    font-size: 15px;
  }
  .needs li.done .tick {
    background: rgb(74 222 128 / 0.12);
    color: #7fe0a6;
  }
  .what {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .what b {
    font-size: 13.5px;
    font-weight: 600;
  }
  .what small {
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.45;
  }
  .all {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--panel-2);
    cursor: pointer;
  }
  .all span {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .all b {
    font-size: 13.5px;
    font-weight: 600;
  }
  .all small {
    color: var(--text-3);
    font-size: 12.5px;
  }
  input[type='checkbox'],
  input[type='radio'] {
    accent-color: var(--accent);
  }
  .all input {
    margin-top: 3px;
  }
  .list {
    max-height: 300px;
    margin: 0;
    padding: 2px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 10px;
    list-style: none;
  }
  .list label {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 10px;
    border-radius: 8px;
    cursor: pointer;
  }
  .list label:hover {
    background: var(--hover);
  }
  .list img,
  .ph {
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: 5px;
    object-fit: cover;
    background: var(--panel-2);
  }
  .ph {
    display: grid;
    place-items: center;
    color: var(--text-3);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 13.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .n {
    flex: none;
    color: var(--text-3);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .privacy {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    color: var(--text-2);
    font-size: 12.5px;
  }
  .privacy select {
    width: auto;
    max-width: 100%;
    height: 32px;
    padding: 0 8px;
    font-size: 12.5px;
  }
  .privacy label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
    cursor: pointer;
  }
  .fine,
  .loading {
    margin: 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .fine :global(svg) {
    display: inline-block;
    margin: 0 6px -2px 0;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--danger);
    font-size: 13px;
  }
  .linklike {
    color: var(--accent-2);
    font: inherit;
  }
</style>
