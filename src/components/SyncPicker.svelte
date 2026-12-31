<script>
  import Icon from './Icon.svelte';
  import SyncOptions from './SyncOptions.svelte';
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

  // What syncing each would leave out (/sync/inspect: each playlist read), found once the list is in.
  let issues = $state.raw(new Map()); // spotify id → { unavailable, local, episodes }
  let checkError = $state('');
  const hasIssue = (x) => Boolean(x && (x.unavailable || x.local || x.episodes));
  const needLook = $derived(mine.filter((p) => hasIssue(issues.get(p.id))));
  const unchecked = $derived(mine.filter((p) => !issues.has(p.id)));
  const checking = $derived(Boolean(choices) && unchecked.length > 0 && !checkError);

  // The list: every playlist in Spotify's order (rows don't jump about as the checks come in),
  // narrowed to those that need a look, or by name.
  let onlyIssues = $state(false);
  let find = $state('');
  const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const shown = $derived.by(() => {
    const q = fold(find.trim());
    return (onlyIssues && needLook.length ? needLook : mine).filter((p) => !q || fold(p.name).includes(q));
  });
  const count = $derived(all ? mine.length : mine.filter((p) => picked.has(p.id)).length);
  const allShown = $derived(shown.length > 0 && shown.every((p) => picked.has(p.id)));
  function toggleShown() {
    const next = new Set(picked);
    for (const p of shown) {
      if (allShown) next.delete(p.id);
      else next.add(p.id);
    }
    picked = next;
  }
  /** What a playlist's sync leaves out, in a few words. */
  function noteOf(x) {
    if (!x) return [];
    const out = [];
    if (x.unavailable) out.push({ warn: true, text: `${fmtCount(x.unavailable)} greyed out on Spotify: won’t come in` });
    if (x.local) out.push({ text: `${fmtCount(x.local)} Spotify local ${x.local === 1 ? 'file' : 'files'}: ${x.local === 1 ? 'comes' : 'come'} in to link; its order there isn’t changed` });
    if (x.episodes) out.push({ text: `${fmtCount(x.episodes)} podcast ${x.episodes === 1 ? 'episode' : 'episodes'}: left out` });
    return out;
  }

  async function load() {
    error = '';
    try {
      choices = (await api('/sync/choices')).playlists;
    } catch (err) {
      error = err.message;
      return;
    }
    // (A few at a time: each is read from Spotify, so a long list fills in as it goes.)
    checkError = '';
    const ids = choices.filter((p) => p.mine).map((p) => p.id);
    for (let i = 0; i < ids.length; i += 10) {
      try {
        const { playlists } = await api('/sync/inspect', { method: 'POST', body: { ids: ids.slice(i, i + 10) }, background: true });
        const next = new Map(issues);
        for (const x of playlists) next.set(x.id, x);
        issues = next;
      } catch (err) {
        checkError = err.message;
        return;
      }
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
  }

  function connect() {
    if (resume) rememberResume(resume);
    connectSpotifyAccount();
  }
</script>

{#if !(needsOnly && keySet && connected && allowed)}
<div class="picker">
  {#if !keySet || !connected || !allowed}
    <p class="lead">Two things to set up first, once. Then you choose your playlists.</p>
    <ol class="needs">
      <li class={{ done: keySet, now: !keySet }}>
        <span class="tick">{#if keySet}<Icon name="check" />{:else}1{/if}</span>
        <span class="what">
          <b>Your Spotify app</b>
          <small>{keySet ? 'Set up.' : 'A free app of your own that Spotify Sync goes through: a couple of minutes, with the steps shown. Its owner needs Spotify Premium.'}</small>
        </span>
        {#if !keySet}<button type="button" class="btn primary sm" onclick={() => setUpSpotify('key')}>Set up…</button>{/if}
      </li>
      <li class={{ now: keySet, off: !keySet }}>
        <span class="tick">2</span>
        <span class="what">
          <b>Your Spotify account</b>
          <small
            >{connected && !allowed
              ? 'Connected before Playlister could sync: connect again, and Spotify asks you to let it read and change your playlists.'
              : 'Connected on Spotify’s own page. Playlister only changes the playlists you sync. You come back here after.'}</small
          >
        </span>
        {#if keySet}
          <button type="button" class="btn primary sm" onclick={connect}>{connected ? 'Connect again…' : 'Connect…'}</button>
        {/if}
      </li>
    </ol>
  {:else if error}
    <p class="error" role="alert"><Icon name="alert" />{error} <button type="button" class="linklike" onclick={load}>Try again</button></p>
  {:else if !choices}
    <p class="fine" role="status"><span class="spin" aria-hidden="true"></span>Looking at your Spotify playlists…</p>
  {:else if !mine.length}
    <p class="fine">{exclude ? 'Every playlist of yours on Spotify is synced already.' : 'You have no playlists of your own on Spotify yet.'}</p>
  {:else}
    {#if !exclude}
      <div class="which" role="radiogroup" aria-label="Which playlists to sync">
        <label class={{ on: all }}>
          <input type="radio" name="sync-which" checked={all} onchange={() => (all = true)} />
          <span><b>All of them ({fmtCount(mine.length)})</b><small>And ones you make later, on Spotify or here</small></span>
        </label>
        <label class={{ on: !all }}>
          <input type="radio" name="sync-which" checked={!all} onchange={() => (all = false)} />
          <span><b>Only those I choose</b><small>Add more any time, in Settings</small></span>
        </label>
      </div>
    {/if}

    <div class="box">
      <div class="tools">
        {#if mine.length > 8}
          <label class="find">
            <Icon name="search" />
            <input
              type="search"
              placeholder="Find a playlist…"
              aria-label="Find a playlist"
              bind:value={find}
              onkeydown={(e) => e.key === 'Enter' && e.preventDefault()}
            />
          </label>
        {/if}
        <span class="count" aria-live="polite"><b>{fmtCount(count)}</b> of {fmtCount(mine.length)} chosen</span>
        {#if !all}
          <button type="button" class="linklike" disabled={!shown.length} onclick={toggleShown}>
            {allShown ? 'Clear' : 'Select'} {shown.length === mine.length ? 'all' : `these ${fmtCount(shown.length)}`}
          </button>
        {/if}
      </div>
      {#if checking}
        <div class="checking" role="status">
          <span class="spin" aria-hidden="true"></span>Checking that everything in them syncs: {fmtCount(mine.length - unchecked.length)} of {fmtCount(mine.length)}
        </div>
      {/if}
      <ul class="list" aria-label="Your Spotify playlists">
        {#each shown as p (p.id)}
          <li>
            <label class={{ fixed: all }}>
              <input type="checkbox" checked={all || picked.has(p.id)} disabled={all} onchange={() => toggle(p.id)} />
              {#if p.art}<img src={p.art} alt="" loading="lazy" referrerpolicy="no-referrer" />{:else}<span class="ph"><Icon name="note" /></span>{/if}
              <span class="names">
                <span class="name" title={p.name}>{p.name}</span>
                {#each noteOf(issues.get(p.id)) as n (n.text)}<small class={['issue', { warn: n.warn }]}>{n.text}</small>{/each}
              </span>
              <span class="n">{fmtCount(p.total)} {p.total === 1 ? 'track' : 'tracks'}</span>
            </label>
          </li>
        {:else}
          <li class="none">No playlist matches “{find.trim()}”</li>
        {/each}
      </ul>
    </div>

    {#if needLook.length}
      <div class="look">
        <Icon name="alert" />
        <div>
          <p>
            <b>{fmtCount(needLook.length)} {needLook.length === 1 ? 'playlist needs' : 'playlists need'} a look</b>: not everything in {needLook.length === 1 ? 'it' : 'them'} syncs as it is.
            <button type="button" class="linklike" aria-pressed={onlyIssues} onclick={() => (onlyIssues = !onlyIssues)}>
              {onlyIssues ? 'Show every playlist' : needLook.length === 1 ? 'Show it' : 'Show them'}
            </button>
          </p>
          {#if needLook.some((p) => issues.get(p.id).unavailable)}
            <p class="fine">
              Spotify doesn’t say what the tracks it greys out are. A <b>Spotify export</b> does: start from one, then turn on sync, and you have
              both.
            </p>
          {/if}
        </div>
      </div>
    {:else if checkError}
      <p class="fine"><Icon name="alert" />Couldn’t check that everything in them syncs ({checkError}). You can sync them all the same.</p>
    {:else if !checking}
      <p class="fine ok"><Icon name="check" />Checked: everything in {mine.length === 1 ? 'it' : 'them'} comes in.</p>
    {/if}

    {#if !exclude}<SyncOptions bind:privacy bind:whenGone />{/if}
  {/if}

  {#if choices && !needsOnly && set}
    <details class="fine missing">
      <summary>Missing a playlist?</summary>
      {#if others.length && !exclude}
        <p>
          {fmtCount(others.length)} {others.length === 1 ? 'playlist' : 'playlists'} you follow {others.length === 1 ? 'was' : 'were'} made by someone else
          ({others
            .slice(0, 3)
            .map((p) => p.name)
            .join(', ')}{others.length > 3 ? '…' : ''}). Spotify only lets Playlister read playlists you made or collaborate on: copy one into a
          playlist of yours on Spotify, or bring it in with a Spotify export.
        </p>
      {/if}
      <p>Liked Songs aren’t synced, only playlists.</p>
    </details>
  {/if}
</div>
{/if}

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
  .needs li.now {
    background: color-mix(in srgb, var(--accent) 7%, transparent);
  }
  .tick {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--hover-strong); /* (to do: neutral; green is for done) */
    color: var(--text-2);
    font-size: 13px;
    font-weight: 600;
  }
  .needs li.now .tick {
    background: var(--accent);
    color: #fff;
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
  /* Phones: the step's button under its text, not squeezing it into a narrow column. */
  @media (max-width: 560px) {
    .needs li {
      flex-wrap: wrap;
    }
    .what {
      flex-basis: calc(100% - 40px);
    }
    .needs li > :global(.btn) {
      margin-left: 40px;
    }
  }
  .what small {
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.45;
  }
  .lead {
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
  }
  .which {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .which label {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 11px 13px;
    border: 1px solid var(--border-2);
    border-radius: 12px;
    cursor: pointer;
    transition:
      border-color 0.15s,
      background 0.15s;
  }
  .which label:hover {
    background: var(--hover);
  }
  .which label.on {
    border-color: rgb(139 123 255 / 0.55);
    background: rgb(139 123 255 / 0.08);
  }
  .which input {
    margin-top: 3px;
  }
  .which span {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .which b {
    font-size: 13.5px;
    font-weight: 600;
  }
  .which small {
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.45;
  }
  input[type='checkbox'],
  input[type='radio'] {
    accent-color: var(--accent);
  }
  .box {
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    min-height: 44px;
    padding: 6px 14px;
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
  }
  .find {
    display: flex;
    flex: 1 1 160px;
    align-items: center;
    gap: 8px;
    color: var(--text-3);
  }
  .find input {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    outline: none;
    font-size: 13px;
  }
  .find:focus-within {
    color: var(--accent-2);
  }
  .count {
    margin-right: auto;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  .find + .count {
    margin-right: 0;
  }
  .count b {
    color: var(--text);
    font-weight: 600;
  }
  .checking {
    padding: 7px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--hover);
    color: var(--text-3);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .list {
    max-height: min(320px, 40dvh);
    margin: 0;
    padding: 4px;
    overflow-y: auto;
    list-style: none;
  }
  .list .none {
    padding: 16px 10px;
    color: var(--text-3);
    font-size: 13px;
    text-align: center;
  }
  .list label {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 10px;
    border-radius: 8px;
    cursor: pointer;
  }
  .list label.fixed {
    cursor: default;
  }
  .list label:not(.fixed):hover {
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
  .names {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .issue {
    color: var(--text-3);
    font-size: 12px;
    line-height: 1.4;
  }
  .issue.warn {
    color: var(--warn);
  }
  .look {
    display: flex;
    gap: 10px;
    padding: 11px 14px;
    border: 1px solid color-mix(in srgb, var(--warn) 28%, transparent);
    border-radius: 12px;
    background: color-mix(in srgb, var(--warn) 7%, transparent);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .look > :global(svg) {
    margin-top: 3px;
    color: var(--warn);
    font-size: 14px;
  }
  .look p {
    margin: 0;
    color: var(--text-2);
  }
  .look p.fine {
    margin-top: 3px;
    color: var(--text-3);
  }
  .look b {
    color: var(--text);
    font-weight: 600;
  }
  .spin {
    display: inline-block;
    width: 11px;
    height: 11px;
    margin: 0 7px -1px 0;
    border: 2px solid var(--border-2);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .name {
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
  .fine {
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
  .fine.ok :global(svg) {
    color: #7fe0a6;
  }
  .missing summary {
    width: fit-content;
    cursor: pointer;
  }
  .missing p {
    margin: 6px 0 0;
  }
  @media (max-width: 560px) {
    .which {
      grid-template-columns: 1fr;
    }
  }
  .linklike:disabled {
    opacity: 0.5;
  }
  .linklike:hover:not(:disabled) {
    text-decoration: underline;
  }
  .linklike {
    color: var(--accent-2);
    font: inherit;
  }
</style>
