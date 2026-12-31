<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import StepBar from './StepBar.svelte';
  import SyncOptions from './SyncOptions.svelte';
  import SyncPicker from './SyncPicker.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { api } from '../lib/api.js';
  import { store } from '../lib/store.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount, fmtDay } from '../lib/util.js';

  /**
   * Spotify Sync, from Settings (ui.syncSetup = { mode }, server/spotifysync.js):
   *   enable  turning it on for the library you have: each playlist paired with its Spotify one (the
   *           one of the same name, a new one, or none), which side is the source of truth for this
   *           first sync, and what that would change, before anything does;
   *   again   back on after it was off: each playlist merged both ways, shown first;
   *   add     more of your Spotify playlists brought in.
   */
  const TRUTH = {
    spotify: ['Go by Spotify', 'Your playlists here become what Spotify has. Changes you made here since are undone; tracks Spotify can’t have stay.'],
    playlister: ['Go by Playlister', 'Your playlists on Spotify become what you have here. Changes made on Spotify since are undone.'],
    both: ['Keep both', 'Each side gets what the other has. Nothing is removed from either.'],
  };

  let dialog = $state();
  const STEPS = [
    { id: 'pair', label: 'Pair playlists' },
    { id: 'truth', label: 'Where they differ' },
    { id: 'preview', label: 'Review' },
  ];
  let step = $state('pair'); // enable: one of STEPS
  let bodyEl = $state();
  let only = $state(''); // the pairs shown: '' all | 'new' those with no Spotify playlist of their name
  let find = $state('');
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
      only = '';
      find = '';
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
  const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const unmatched = $derived((rows ?? []).filter((r) => !r.match));
  const shownRows = $derived.by(() => {
    const q = fold(find.trim());
    return (only === 'new' && unmatched.length ? unmatched : (rows ?? [])).filter((r) => !q || fold(r.name).includes(q));
  });
  /** Every playlist without one on Spotify: made there, or not synced. */
  const setUnmatched = (choice) => unmatched.forEach((r) => (r.choice = choice));
  const unmatchedNew = $derived(unmatched.length > 0 && unmatched.every((r) => r.choice === 'new'));

  function goTo(id) {
    step = id;
    error = '';
    bodyEl?.scrollTo(0, 0);
  }
  const back = () => goTo(STEPS[STEPS.findIndex((x) => x.id === step) - 1].id);

  const pairs = $derived((rows ?? []).filter((r) => r.choice).map((r) => ({ playlistId: r.id, spotifyId: r.choice })));

  async function loadPreview() {
    busy = 'preview';
    error = '';
    try {
      preview = (await api('/sync/preview', { method: 'POST', body: mode === 'again' ? { again: true } : { pairs, truth } })).playlists;
      goTo('preview');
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
        toast(`Bringing in ${playlists(addChoice.spotifyIds.length)} from Spotify`);
      } else {
        await api('/sync/enable', { method: 'POST', body: mode === 'again' ? { again: true } : { pairs, truth, all, privacy, whenGone } });
        toast(mode === 'again' ? 'Spotify Sync is back on' : `Spotify Sync is on, for ${playlists(pairs.length)}`);
      }
      await store.refresh();
      close();
    } catch (err) {
      error = err.message;
    } finally {
      busy = '';
    }
  }

  const playlists = (n) => `${fmtCount(n)} ${n === 1 ? 'playlist' : 'playlists'}`;
  const total = (p) => p.here.add.count + p.here.remove.count + p.there.add.count + p.there.remove.count;
  const lots = (p) => p.here.remove.count >= 25 || p.there.remove.count >= 25;
  // The review: what changes on each side in all, the playlists that change, then those that don't.
  const changing = $derived((preview ?? []).filter((p) => total(p) || p.unlisted?.count));
  const same = $derived((preview ?? []).filter((p) => !total(p) && !p.unlisted?.count));
  const sums = $derived(
    [['Here', 'here'], ['On Spotify', 'there']].map(([label, k]) => ({
      label,
      add: (preview ?? []).reduce((n, p) => n + p[k].add.count, 0),
      remove: (preview ?? []).reduce((n, p) => n + p[k].remove.count, 0),
    })),
  );
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="sync-setup" aria-label="Spotify Sync" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.syncSetup}
    <div class="wrap">
      <header>
        <span class="logo"><Icon name="spotify" /></span>
        <div>
          <h2>{mode === 'add' ? 'Sync more playlists' : mode === 'again' ? 'Turn Spotify Sync back on' : 'Turn on Spotify Sync'}</h2>
          {#if mode !== 'enable' || step === 'pair'}<p>
            {#if mode === 'add'}
              Your Spotify playlists that aren’t synced yet: the ones you choose are brought in, into “Synced from Spotify”, and synced from
              then on. One you have here already by the same name is joined to it instead (nothing is removed).
            {:else if mode === 'again'}
              Each playlist that was synced is merged both ways: what either side got while sync was off reaches the other, and nothing is
              removed. This is what changes.
            {:else if ui.syncSetup?.fromExport}
              Your playlists from the export, each paired with the Spotify playlist of the same name (or a new one), kept the same both ways
              from now on.{ui.syncSetup.fromExport.newest
                ? ` The export’s newest change is from ${fmtDay(ui.syncSetup.fromExport.newest)}: going by Spotify brings in what changed there since.`
                : ''} Tracks Spotify greys out stay here, from the export, and sync leaves them be.
            {:else}
              Your playlists here, each paired with the Spotify playlist of the same name (or a new one), kept the same both ways from now
              on. You see what changes before anything does.
            {/if}
          </p>{/if}
        </div>
        <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>
      {#if mode === 'enable' && set}
        <div class="steps"><StepBar steps={STEPS} at={step} onpick={goTo} busy={Boolean(busy)} /></div>
      {/if}

      <div class="body" bind:this={bodyEl}>
        <SyncPicker needsOnly bind:set resume="sync-setup:{mode}" />
        {#if set && mode === 'add'}
          <SyncPicker exclude bind:value={addChoice} bind:ready={addReady} resume="sync-setup:add" />
        {:else if set && mode === 'enable' && step === 'pair'}
          {#if !rows}
            {#if !error}<p class="loading" role="status">Looking at your playlists, here and on Spotify…</p>{/if}
          {:else if !rows.length}
            <p class="loading">No playlists to pair: you have none here yet, or each is synced already.</p>
          {:else}
            <div class="box">
              <div class="tools">
                {#if rows.length > 8}
                  <label class="find"><Icon name="search" /><input type="search" placeholder="Find a playlist…" aria-label="Find a playlist" bind:value={find} /></label>
                {/if}
                {#if unmatched.length && unmatched.length < rows.length}
                  <div class="chips" role="group" aria-label="Show">
                    <button type="button" aria-pressed={!only} class={{ on: !only }} onclick={() => (only = '')}>All {fmtCount(rows.length)}</button>
                    <button type="button" aria-pressed={only === 'new'} class={{ on: only === 'new' }} onclick={() => (only = 'new')}>Not on Spotify {fmtCount(unmatched.length)}</button>
                  </div>
                {/if}
                <span class="count" aria-live="polite"><b>{fmtCount(pairs.length)}</b> of {fmtCount(rows.length)} will sync</span>
              </div>
              <ul class="pairs" aria-label="Your playlists, and the Spotify playlist each is synced with">
                {#each shownRows as r (r.id)}
                  <li class={{ off: !r.choice }}>
                    <span class="name"><span title={r.name}>{r.name}</span><small>{fmtCount(r.tracks)} {r.tracks === 1 ? 'track' : 'tracks'}</small></span>
                    <span class="link"><Icon name={r.choice ? 'sync' : 'x'} /></span>
                    <select class="input" bind:value={r.choice} aria-label="Sync {r.name} with">
                      {#if r.match}<option value={r.match.spotifyId}>Spotify’s “{r.match.name}” ({fmtCount(r.match.total)})</option>{/if}
                      <option value="new">A new Spotify playlist</option>
                      <option value="">Don’t sync</option>
                    </select>
                  </li>
                {:else}
                  <li class="nothing">No playlist matches “{find.trim()}”</li>
                {/each}
              </ul>
            </div>
            {#if unmatched.length}
              <p class="hint">
                {playlists(unmatched.length)} {unmatched.length === 1 ? 'has' : 'have'} no Spotify playlist of the same name.
                <button type="button" class="linklike" onclick={() => setUnmatched(unmatchedNew ? '' : 'new')}>
                  {unmatchedNew ? 'Don’t sync' : 'Make'} {unmatched.length === 1 ? 'it' : 'them'}{unmatchedNew ? '' : ' on Spotify'}
                </button>
              </p>
            {/if}
            {#if store.info.spotifySync?.paused?.kind === 'account'}
              <p class="hint warn-text">
                <Icon name="alert" />Your playlists stop syncing with the Spotify account they synced with before (they stay as they are there),
                and sync with the one connected now.
              </p>
            {/if}
          {/if}
        {:else if set && mode === 'enable' && step === 'truth'}
          <fieldset class="truth">
            <legend>Where a playlist isn’t the same here and on Spotify now:</legend>
            {#each Object.entries(TRUTH) as [k, [label, what]] (k)}
              <label class={{ on: truth === k }}>
                <input type="radio" name="truth" value={k} bind:group={truth} />
                <span><b>{label}</b><small>{what}</small></span>
              </label>
            {/each}
          </fieldset>
          <p class="hint">Only for this first sync. After it, changes on either side follow on the other.</p>
          <label class="also">
            <span><b>Sync all from now on</b><small>Playlists you make later, here or on Spotify, are synced too</small></span>
            <input type="checkbox" bind:checked={all} />
          </label>
          <SyncOptions bind:privacy bind:whenGone />
        {:else if set && preview}
          {#if !preview.length}
            <p class="loading">Nothing to sync.</p>
          {:else}
            <div class="sums">
              {#each sums as x (x.label)}
                <div>
                  <span class="side">{x.label}</span>
                  {#if x.add || x.remove}
                    <span>{#if x.add}<b class="add">+{fmtCount(x.add)}</b> added{/if}{x.add && x.remove ? ' · ' : ''}{#if x.remove}<b class="remove">−{fmtCount(x.remove)}</b> removed{/if}</span>
                  {:else}<span class="none">No track changes</span>{/if}
                </div>
              {/each}
            </div>
          {/if}
          <ul class="preview">
            {#each changing as p (p.playlistId)}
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
          {#if same.length}
            <details class="same-all">
              <summary><Icon name="check" />{playlists(same.length)} the same on both sides already</summary>
              <p>{same.map((p) => p.name).join(' · ')}</p>
            </details>
          {/if}
        {:else if set && mode === 'again' && !preview && !error}
          <p class="loading">Looking at what changed on each side…</p>
        {/if}
        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        {#if mode === 'enable' && step !== 'pair'}
          <button type="button" class="btn ghost" disabled={Boolean(busy)} onclick={back}>Back</button>
        {:else}
          <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        {/if}
        <span class="grow"></span>
        {#if mode === 'add'}
          <button type="button" class="btn primary" disabled={!set || !addReady || Boolean(busy)} onclick={go}>
            {busy === 'go' ? 'Starting…' : addChoice.spotifyIds.length ? `Sync ${playlists(addChoice.spotifyIds.length)}` : 'Choose playlists to sync'}
          </button>
        {:else if mode === 'enable' && step === 'pair'}
          <button type="button" class="btn primary" disabled={!set || !pairs.length} onclick={() => goTo('truth')}>Continue</button>
        {:else if mode === 'enable' && step === 'truth'}
          <button type="button" class="btn primary" disabled={!set || !pairs.length || Boolean(busy)} onclick={loadPreview}>
            {busy === 'preview' ? 'Looking at both sides…' : 'See what changes'}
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
    align-items: center;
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
  header:has(p) {
    align-items: flex-start;
  }
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  header p {
    margin: 6px 0 0;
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
  .steps {
    padding: 14px 24px 14px;
    border-bottom: 1px solid var(--border);
  }
  .box {
    flex: none;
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
    flex: 1 1 150px;
    align-items: center;
    gap: 8px;
    color: var(--text-3);
  }
  .find:focus-within {
    color: var(--accent-2);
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
  .chips {
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: 99px;
    background: var(--hover);
  }
  .chips button {
    padding: 4px 11px;
    border-radius: 99px;
    color: var(--text-3);
    font-size: 12px;
    font-weight: 600;
  }
  .chips button.on {
    background: var(--hover-strong);
    color: var(--text);
  }
  .count {
    margin-left: auto;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  .count b {
    color: var(--text);
    font-weight: 600;
  }
  .hint {
    margin: 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .linklike {
    color: var(--accent-2);
    font: inherit;
  }
  .linklike:hover {
    text-decoration: underline;
  }
  .also {
    display: flex;
    flex: none;
    align-items: center;
    gap: 14px;
    padding: 11px 14px;
    border: 1px solid var(--border);
    border-radius: 12px;
    cursor: pointer;
  }
  .also:hover {
    background: var(--hover);
  }
  .also span {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 1px;
  }
  .also b {
    font-size: 13px;
    font-weight: 600;
  }
  .also small {
    color: var(--text-3);
    font-size: 12.5px;
  }
  .also input {
    width: 16px;
    height: 16px;
  }
  .sums {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    font-size: 13px;
    color: var(--text-2);
  }
  .sums > div {
    padding: 11px 14px;
    border-radius: 12px;
    background: var(--panel-2);
  }
  .sums b {
    font-size: 16px;
    font-weight: 700;
  }
  .sums .add {
    color: #7fe0a6;
  }
  .sums .remove {
    color: var(--warn);
  }
  .same-all summary {
    color: var(--text-2);
  }
  .same-all summary :global(svg) {
    display: inline-block;
    margin: 0 6px -2px 4px;
    color: #7fe0a6;
  }
  .loading {
    margin: 0;
    color: var(--text-3);
    font-size: 13px;
  }
  .pairs {
    max-height: min(340px, 42dvh);
    margin: 0;
    padding: 0;
    overflow-y: auto;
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
  .pairs li.off .name {
    opacity: 0.5;
  }
  .pairs li.nothing {
    justify-content: center;
    padding: 16px;
    color: var(--text-3);
    font-size: 13px;
  }
  .link {
    color: #7fe0a6;
    font-size: 14px;
  }
  .off .link {
    color: var(--text-3);
  }
  .name {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    font-size: 13.5px;
  }
  .name > span {
    overflow: hidden;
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
  .warn-text {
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
    .link {
      display: none;
    }
    .steps {
      padding: 12px 16px;
    }
    .sums {
      grid-template-columns: 1fr;
    }
    .pairs select {
      width: 100%;
    }
    .sides {
      grid-template-columns: 1fr;
    }
  }
</style>
