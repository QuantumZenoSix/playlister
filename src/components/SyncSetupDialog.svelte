<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import SyncPicker from './SyncPicker.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { api } from '../lib/api.js';
  import { store } from '../lib/store.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount } from '../lib/util.js';

  /**
   * Spotify Sync, from Settings (ui.syncSetup = { mode }, server/spotifysync.js):
   *   enable  turning it on for the library you have: each playlist paired with its Spotify one (the
   *           one of the same name, a new one, or none), which side is the source of truth for this
   *           first sync, and what that would change, before anything does;
   *   again   back on after it was off: each playlist merged both ways, shown first;
   *   add     more of your Spotify playlists brought in.
   */
  const TRUTH = {
    spotify: ['Spotify', 'Playlister’s playlists become what Spotify has (tracks Spotify can’t have stay). Changes made here since, tests say, are undone.'],
    playlister: ['Playlister', 'Spotify’s playlists become what you have here. Changes made on Spotify since are undone.'],
    both: ['Both, kept together', 'Each side gets what the other has; nothing is removed from either.'],
  };

  let dialog = $state();
  let step = $state('pair'); // 'pair' | 'preview'
  let set = $state(false); // what Spotify Sync needs is there (SyncPicker)
  let rows = $state(null); // enable: [{ id, name, tracks, match, choice: spotifyId | 'new' | '' }]
  let truth = $state('spotify');
  let all = $state(false);
  let privacy = $state('private');
  let whenGone = $state('folder');
  let preview = $state(null); // [{ playlistId, name, spotifyName, here, there }]
  let addChoice = $state({ spotifyIds: [], all: false, privacy: 'private' });
  let addReady = $state(false);
  let busy = $state('');
  let error = $state('');
  const mode = $derived(ui.syncSetup?.mode ?? 'enable');

  $effect(() => {
    if (!ui.syncSetup) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      step = 'pair';
      rows = null;
      preview = null;
      error = '';
      busy = '';
      truth = 'spotify';
      if (!dialog.open) dialog.showModal();
    });
  });
  // (Once Spotify Sync has what it needs: the playlists to pair, or what turning it back on changes.)
  $effect(() => {
    if (!ui.syncSetup || !set) return;
    untrack(() => {
      if (mode === 'enable' && !rows) loadMatches();
      if (mode === 'again' && !preview) loadPreview();
    });
  });

  const close = () => (ui.syncSetup = null);

  async function loadMatches() {
    try {
      const { playlists } = await api('/sync/matches');
      // (Syncing with another account instead: the ones synced with the old one can be paired too.)
      const switching = store.info.spotifySync?.paused?.kind === 'account';
      rows = playlists.filter((p) => switching || !p.synced).map((p) => ({ ...p, choice: p.match?.spotifyId ?? '' }));
    } catch (err) {
      error = err.message;
    }
  }
  const pairs = $derived((rows ?? []).filter((r) => r.choice).map((r) => ({ playlistId: r.id, spotifyId: r.choice })));

  async function loadPreview() {
    busy = 'preview';
    error = '';
    try {
      preview = (await api('/sync/preview', { method: 'POST', body: mode === 'again' ? { again: true } : { pairs, truth } })).playlists;
      step = 'preview';
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  async function go() {
    busy = 'go';
    error = '';
    try {
      if (mode === 'add') {
        await api('/sync/add', { method: 'POST', body: { spotifyIds: addChoice.spotifyIds } });
        toast(`Bringing in ${fmtCount(addChoice.spotifyIds.length)} playlists from Spotify`);
      } else {
        await api('/sync/enable', { method: 'POST', body: mode === 'again' ? { again: true } : { pairs, truth, all, privacy, whenGone } });
        toast(mode === 'again' ? 'Spotify Sync is back on' : `Spotify Sync is on, for ${fmtCount(pairs.length)} playlists`);
      }
      await store.refresh();
      close();
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  const total = (p) => p.here.add.count + p.here.remove.count + p.there.add.count + p.there.remove.count;
  const lots = (p) => p.here.remove.count >= 25 || p.there.remove.count >= 25;
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="sync-setup" aria-label="Spotify Sync" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.syncSetup}
    <div class="wrap">
      <header>
        <span class="logo"><Icon name="spotify" /></span>
        <div>
          <h2>{mode === 'add' ? 'Sync more playlists' : mode === 'again' ? 'Turn Spotify Sync back on' : 'Turn on Spotify Sync'}</h2>
          <p>
            {#if mode === 'add'}
              Your Spotify playlists that aren’t synced yet: the ones you choose are brought in, into “Synced from Spotify”, and synced from
              then on.
            {:else if mode === 'again'}
              Each playlist that was synced is merged both ways: what either side got while sync was off reaches the other, and nothing is
              removed. This is what changes.
            {:else if ui.syncSetup?.fromExport}
              Your playlists from the export, each paired with the Spotify playlist of the same name (or a new one), kept the same both ways
              from now on.{ui.syncSetup.fromExport.newest
                ? ` The export’s newest change is from ${new Date(ui.syncSetup.fromExport.newest).toLocaleDateString()}: going by Spotify brings in what changed there since.`
                : ''} Tracks Spotify greys out stay here, from the export, and sync leaves them be.
            {:else}
              Your playlists here, each paired with the Spotify playlist of the same name (or a new one), kept the same both ways from now
              on. First, which side wins where they differ now.
            {/if}
          </p>
        </div>
        <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        <SyncPicker needsOnly bind:set resume="settings-sync" />
        {#if set && mode === 'add'}
          <SyncPicker exclude bind:value={addChoice} bind:ready={addReady} resume="settings-sync" />
        {:else if set && mode === 'enable' && step === 'pair'}
          {#if !rows}
            <p class="loading">Looking at your playlists, here and on Spotify…</p>
          {:else}
            <ul class="pairs" aria-label="Your playlists, and the Spotify playlist each is synced with">
              {#each rows as r (r.id)}
                <li>
                  <span class="name">{r.name}<small>{fmtCount(r.tracks)} tracks</small></span>
                  <select class="input" bind:value={r.choice} aria-label="Sync {r.name} with">
                    <option value="">Don’t sync</option>
                    {#if r.match}<option value={r.match.spotifyId}>Spotify’s “{r.match.name}” ({fmtCount(r.match.total)})</option>{/if}
                    <option value="new">A new Spotify playlist</option>
                  </select>
                </li>
              {/each}
            </ul>
            <fieldset class="truth">
              <legend>Where they differ now, go by</legend>
              {#each Object.entries(TRUTH) as [k, [label, what]] (k)}
                <label class={{ on: truth === k }}>
                  <input type="radio" name="truth" value={k} bind:group={truth} />
                  <span><b>{label}</b><small>{what}</small></span>
                </label>
              {/each}
            </fieldset>
            <label class="line">
              <input type="checkbox" bind:checked={all} />
              <span>Sync all: playlists made later, here or on Spotify, are synced too</span>
            </label>
            <div class="line">
              <span>New playlists on Spotify are</span>
              <label><input type="radio" name="privacy" value="private" bind:group={privacy} />private</label>
              <label><input type="radio" name="privacy" value="public" bind:group={privacy} />public</label>
            </div>
            <label class="line">
              <span>Synced playlists you delete on Spotify</span>
              <select class="input" bind:value={whenGone}>
                <option value="folder">move to a “Deleted in Spotify” folder here</option>
                <option value="delete">delete here too</option>
                <option value="keep">stay here as they are</option>
              </select>
            </label>
            {#if store.info.spotifySync?.paused?.kind === 'account'}
              <p class="line warn-text">
                <Icon name="alert" />Your playlists stop syncing with the Spotify account they synced with before (they stay as they are there),
                and sync with the one connected now.
              </p>
            {/if}
          {/if}
        {:else if set && preview}
          {#if !preview.length}
            <p class="loading">Nothing to sync.</p>
          {/if}
          <ul class="preview">
            {#each preview as p (p.playlistId)}
              <li class={{ lots: lots(p) }}>
                <div class="what">
                  <b>{p.name}</b>
                  <small>{p.spotifyName == null ? 'a new Spotify playlist' : `Spotify’s “${p.spotifyName}”`}</small>
                </div>
                {#if p.unlisted?.count}
                  <details class="greyed">
                    <summary>{fmtCount(p.unlisted.count)} greyed out on Spotify: kept here, left alone there</summary>
                    <p>{p.unlisted.names.join(' · ')}{p.unlisted.count > p.unlisted.names.length ? ' …' : ''}</p>
                  </details>
                {/if}
                {#if !total(p)}
                  <p class="same"><Icon name="check" />The same on both sides already</p>
                {:else}
                  <div class="sides">
                    {#each [['Here', p.here], ['On Spotify', p.there]] as [side, d] (side)}
                      <div>
                        <span class="side">{side}</span>
                        {#if d.add.count}<details><summary class="add">+{fmtCount(d.add.count)} added</summary><p>{d.add.names.join(' · ')}{d.add.count > d.add.names.length ? ' …' : ''}</p></details>{/if}
                        {#if d.remove.count}<details><summary class="remove">−{fmtCount(d.remove.count)} removed</summary><p>{d.remove.names.join(' · ')}{d.remove.count > d.remove.names.length ? ' …' : ''}</p></details>{/if}
                        {#if !d.add.count && !d.remove.count}<span class="none">no change</span>{/if}
                      </div>
                    {/each}
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {:else if set && mode === 'again' && !preview}
          <p class="loading">Looking at what changed on each side…</p>
        {/if}
        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        {#if mode === 'enable' && step === 'preview'}<button type="button" class="btn ghost" onclick={() => (step = 'pair')}>Back</button>{/if}
        <span class="grow"></span>
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        {#if mode === 'add'}
          <button type="button" class="btn primary" disabled={!set || !addReady || Boolean(busy)} onclick={go}>
            {busy === 'go'
              ? 'Starting…'
              : addChoice.spotifyIds.length
                ? `Sync ${fmtCount(addChoice.spotifyIds.length)} ${addChoice.spotifyIds.length === 1 ? 'playlist' : 'playlists'}`
                : 'Choose playlists to sync'}
          </button>
        {:else if mode === 'enable' && step === 'pair'}
          <button type="button" class="btn primary" disabled={!set || !pairs.length || Boolean(busy)} onclick={loadPreview}>
            {busy === 'preview' ? 'Looking…' : pairs.length ? `See what changes (${fmtCount(pairs.length)})` : 'Choose playlists to pair'}
          </button>
        {:else}
          <button type="button" class="btn primary" disabled={!set || !preview || Boolean(busy)} onclick={go}>
            {busy === 'go' ? 'Syncing…' : mode === 'again' ? 'Turn sync back on' : 'Turn on sync'}
          </button>
        {/if}
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .sync-setup {
    width: min(680px, calc(100vw - 24px));
  }
  .wrap {
    display: flex;
    flex-direction: column;
    max-height: calc(var(--room) - 34px);
  }
  header {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 22px 16px 6px 24px;
  }
  header > div {
    flex: 1;
    min-width: 0;
  }
  .logo {
    display: grid;
    flex: none;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: 12px;
    background: rgb(30 215 96 / 0.12);
    color: #1ed760;
    font-size: 20px;
  }
  h2 {
    margin: 2px 0 6px;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  header p {
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow-y: auto;
    padding: 14px 24px 16px;
  }
  .loading {
    margin: 0;
    color: var(--text-3);
    font-size: 13px;
  }
  .pairs {
    max-height: 260px;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 10px;
    list-style: none;
  }
  .pairs li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px 6px 12px;
  }
  .pairs li + li {
    border-top: 1px solid var(--border);
  }
  .name {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
    font-size: 13.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name small {
    color: var(--text-3);
    font-size: 12px;
  }
  .pairs select {
    flex: none;
    width: 230px;
    height: 32px;
    padding: 0 8px;
    font-size: 12.5px;
  }
  .truth {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .truth legend {
    margin-bottom: 6px;
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 600;
  }
  .truth label {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    cursor: pointer;
  }
  .truth label.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }
  .truth span {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .truth b {
    font-size: 13.5px;
    font-weight: 600;
  }
  .truth small {
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.45;
  }
  input[type='checkbox'],
  input[type='radio'] {
    accent-color: var(--accent);
  }
  .truth input {
    margin-top: 3px;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    color: var(--text-2);
    font-size: 13px;
  }
  .line label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
    cursor: pointer;
  }
  label.line {
    cursor: pointer;
  }
  .line select {
    width: auto;
    max-width: 100%;
    height: 32px;
    padding: 0 8px;
    font-size: 12.5px;
  }
  .warn-text {
    margin: 0;
    color: var(--warn);
    line-height: 1.5;
  }
  .warn-text :global(svg) {
    display: inline-block;
    margin: 0 6px -2px 0;
  }
  .preview {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .preview li {
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
  }
  .preview li.lots {
    border-color: color-mix(in srgb, var(--warn) 45%, transparent);
  }
  .what {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
  }
  .what b {
    font-size: 13.5px;
  }
  .what small {
    color: var(--text-3);
    font-size: 12px;
  }
  .greyed {
    margin: 6px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .greyed summary {
    cursor: pointer;
  }
  .greyed p {
    margin: 4px 0 0;
    line-height: 1.5;
  }
  .same {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 6px 0 0;
    color: #7fe0a6;
    font-size: 12.5px;
  }
  .sides {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin-top: 8px;
  }
  .side {
    display: block;
    margin-bottom: 2px;
    color: var(--text-3);
    font-size: 11px;
    font-weight: 650;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
  details {
    font-size: 12.5px;
  }
  summary {
    cursor: pointer;
  }
  summary.add {
    color: #7fe0a6;
  }
  summary.remove {
    color: var(--warn);
  }
  details p {
    margin: 4px 0 6px;
    color: var(--text-2);
    line-height: 1.5;
  }
  .none {
    color: var(--text-3);
    font-size: 12.5px;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--danger);
    font-size: 13px;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
  }
  .grow {
    flex: 1;
  }
  @media (max-width: 560px) {
    header {
      padding: 18px 12px 4px 16px;
    }
    .body {
      padding: 12px 16px 14px;
    }
    footer {
      flex-wrap: wrap;
      padding: 12px 16px 16px;
    }
    .pairs li {
      flex-direction: column;
      align-items: stretch;
    }
    .pairs select {
      width: 100%;
    }
    .sides {
      grid-template-columns: 1fr;
    }
  }
</style>
