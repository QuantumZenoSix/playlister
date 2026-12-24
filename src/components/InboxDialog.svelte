<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import MenuPanel from './MenuPanel.svelte';
  import PlaylistCover from './PlaylistCover.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { api } from '../lib/api.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount, fmtTime } from '../lib/util.js';

  /**
   * The inbox window: tracks from your Spotify playlist named "Playlister" that aren't in any of
   * your playlists yet. Each comes with a suggested playlist (the one with the most tracks by
   * its artist, else the one whose genres fit best; see server/inbox.js), which you can change;
   * ticked ones are added together. Several ticked can be put into one playlist at once (or left
   * out), and Shift-click ticks a run of them. "Leave out" keeps a track from coming back (and can
   * be undone).
   * Playlists can be kept out of suggestions ("Never suggested": catch-alls that hold a bit of
   * everything), here or with the ✕ beside a suggested playlist in the picker.
   */
  let dialog = $state();
  let view = $state.raw(null); // { summary, tasks, dismissed, genres }
  let choice = $state({}); // spotify id → playlist id
  let ticked = $state({}); // spotify id → true
  let touched = new Set(); // ids you changed (later suggestions don't overwrite them)
  let busy = $state(false);
  let error = $state('');
  let showLeft = $state(false);
  let picker = $state(null); // { id, at } while choosing a playlist for a track
  let pollTimer;

  $effect(() => {
    if (!ui.inbox) {
      clearTimeout(pollTimer);
      picker = null;
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      view = null;
      choice = {};
      ticked = {};
      touched = new Set();
      error = '';
      showLeft = false;
      if (!dialog.open) dialog.showModal();
      load();
    });
  });

  async function load() {
    clearTimeout(pollTimer);
    try {
      const v = await api('/inbox', { background: true });
      if (!ui.inbox) return;
      view = v;
      // Suggestions fill in what you haven't chosen yourself (and change with them).
      const c = { ...choice };
      const t = { ...ticked };
      for (const task of v.tasks) {
        if (touched.has(task.id)) continue;
        c[task.id] = task.suggestion?.playlistId ?? '';
        t[task.id] = Boolean(c[task.id]);
      }
      choice = c;
      ticked = t;
      if (v.genres?.learning) pollTimer = setTimeout(load, 4000); // (better suggestions as genres come in)
    } catch (err) {
      error = err.message;
    }
  }

  const close = () => (ui.inbox = false);
  const tasks = $derived(view?.tasks ?? []);
  const skip = $derived((view?.skip ?? []).filter((id) => store.listById.has(id)));
  const ready = $derived(tasks.filter((t) => ticked[t.id] && choice[t.id] && store.listById.has(choice[t.id])));
  const nameOf = (id) => store.listById.get(id)?.name ?? '';
  const plural = (n, w) => `${fmtCount(n)} ${n === 1 ? w : `${w}s`}`;

  function choose(id, playlistId) {
    touched.add(id);
    choice = { ...choice, [id]: playlistId };
    ticked = { ...ticked, [id]: true };
  }
  function toggle(id, on) {
    touched.add(id);
    ticked = { ...ticked, [id]: on };
  }

  // ── Several at once ─────────────────────────────────────────────────────
  const selected = $derived(tasks.filter((t) => ticked[t.id]));
  const noPlaylist = $derived(selected.length - ready.length);
  let lastTick = null; // (the last tick box clicked: Shift-click ticks the run from there)
  function tickClick(e, i, task) {
    const on = e.currentTarget.checked;
    if (e.shiftKey && lastTick != null && lastTick !== i) {
      const next = { ...ticked };
      for (const t of tasks.slice(Math.min(lastTick, i), Math.max(lastTick, i) + 1)) {
        touched.add(t.id);
        next[t.id] = on;
      }
      ticked = next;
    } else toggle(task.id, on);
    lastTick = i;
  }
  function tickAll(on) {
    for (const t of tasks) touched.add(t.id);
    ticked = Object.fromEntries(tasks.map((t) => [t.id, on]));
    lastTick = null;
  }
  /** The ticked tracks all go into `playlistId`. */
  function chooseMany(ids, playlistId) {
    const next = { ...choice };
    for (const id of ids) {
      touched.add(id);
      next[id] = playlistId;
    }
    choice = next;
  }
  /** A playlist for the ticked ones: first those suggested for them (the most of them first), then all. */
  function openBulkPicker(e) {
    const r = e.currentTarget.getBoundingClientRect();
    const ids = selected.map((t) => t.id);
    const counts = new Map();
    for (const t of selected) {
      const fits = new Set([t.suggestion, ...t.options].filter((o) => o && store.listById.has(o.playlistId)).map((o) => o.playlistId));
      for (const id of fits) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const items = [];
    if (counts.size) {
      items.push({ heading: `Suggested for ${ids.length === 1 ? 'it' : 'these'}` });
      for (const [id, n] of [...counts].sort((a, b) => b[1] - a[1] || nameOf(a[0]).localeCompare(nameOf(b[0])))) {
        items.push({ label: nameOf(id), cover: id, hint: ids.length > 1 ? (n === ids.length ? `for all ${n}` : `for ${n} of ${ids.length}`) : undefined, run: () => chooseMany(ids, id) });
      }
      items.push('-');
    }
    items.push({ heading: 'All playlists' });
    for (const l of store.lists) items.push({ label: l.name, cover: l.id, run: () => chooseMany(ids, l.id) });
    picker = picker?.id === 'bulk' ? null : { id: 'bulk', at: { anchor: r }, items };
  }

  function openPicker(e, task) {
    const r = e.currentTarget.getBoundingClientRect();
    picker = picker?.id === task.id ? null : { id: task.id, at: { anchor: r }, items: pickerItems(task) };
  }
  function pickerItems(task) {
    const listed = new Set();
    const items = [];
    const suggested = [task.suggestion, ...task.options].filter((o) => o && store.listById.has(o.playlistId) && !listed.has(o.playlistId) && listed.add(o.playlistId));
    if (suggested.length) {
      items.push({ heading: 'Suggested' });
      for (const o of suggested) {
        items.push({
          label: nameOf(o.playlistId),
          cover: o.playlistId,
          hint: o.note,
          checked: choice[task.id] === o.playlistId,
          run: () => choose(task.id, o.playlistId),
          remove: { label: `Never suggest “${nameOf(o.playlistId)}”`, run: () => setSkip([...skip, o.playlistId]) },
        });
      }
      items.push('-');
    }
    items.push({ heading: 'All playlists' });
    for (const l of store.lists) items.push({ label: l.name, cover: l.id, checked: choice[task.id] === l.id, run: () => choose(task.id, l.id) });
    return items;
  }
  /** Adding to "Never suggested": any playlist not on it yet. */
  function openSkipPicker(e) {
    const r = e.currentTarget.getBoundingClientRect();
    const items = [{ heading: 'Never suggest' }];
    for (const l of store.lists) if (!skip.includes(l.id)) items.push({ label: l.name, cover: l.id, run: () => setSkip([...skip, l.id]) });
    picker = picker?.id === 'skip' ? null : { id: 'skip', at: { anchor: r }, items };
  }
  /** Saves the playlists never suggested; suggestions you haven't changed follow. */
  async function setSkip(ids) {
    busy = true;
    error = '';
    try {
      await api('/inbox/skip', { method: 'PUT', body: { playlistIds: ids }, background: true });
      await load();
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }

  function onPick(item) {
    picker = null;
    item.run?.();
  }
  function onwindowdown(e) {
    if (picker && !e.target.closest?.('.menu') && !e.target.closest?.('.target, .skip-add, .bulk-put')) picker = null;
  }
  function oncancel(e) {
    if (picker) {
      e.preventDefault(); // (Esc closes the playlist list first)
      picker = null;
    }
  }

  async function add() {
    busy = true;
    error = '';
    try {
      const items = ready.map((t) => ({ id: t.id, playlistId: choice[t.id] }));
      const r = await api('/inbox/apply', { method: 'POST', body: { items }, background: true });
      await store.refresh();
      toast(`Added ${plural(r.added, 'track')} to your playlists${r.created ? ` (${fmtCount(r.created)} new to your library)` : ''}`);
      for (const t of ready) touched.delete(t.id);
      await load();
      if (!view?.tasks.length && !view?.dismissed.length) close();
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }

  async function leaveOut(ids, restore = false) {
    busy = true;
    error = '';
    try {
      await api('/inbox/dismiss', { method: 'POST', body: { ids, restore }, background: true });
      for (const id of ids) touched.delete(id);
      await load();
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }
</script>

<svelte:window onpointerdown={onwindowdown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class="inbox-dialog"
  aria-label="Put tracks from Spotify into playlists"
  onclose={close}
  {oncancel}
  onclick={(e) => e.target === dialog && close()}
>
  {#if ui.inbox}
    <div class="wrap">
      <header>
        <div>
          <h2><span class="logo"><Icon name="spotify" /></span>Put tracks into playlists</h2>
          <p class="sub">
            {#if view?.summary.found}
              From <a href={view.summary.playlistUrl} target="_blank" rel="noopener noreferrer">{view.summary.name || 'Playlister'}</a> on Spotify.
            {/if}
            Each is suggested the playlist with the most tracks by its artist, or else the one whose genres fit best. Change any (or tick several and
            put them into one playlist together), then add the ticked ones.
          </p>
        </div>
        <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        {#if !view}
          <div class="state"><span class="spinner" aria-hidden="true"></span>Looking…</div>
        {:else}
          <div class="skip">
            <span class="skip-label" title="Playlists that hold a bit of everything (like a catch-all) would win too often: they're never suggested. Tracks in them still count as being in a playlist.">Never suggested:</span>
            {#each skip as id (id)}
              <span class="chip">
                <PlaylistCover {id} name={nameOf(id)} size="tiny" /><span class="chip-name" title={nameOf(id)}>{nameOf(id)}</span>
                <button class="chip-x" title="Suggest “{nameOf(id)}” again" aria-label="Suggest {nameOf(id)} again" disabled={busy} onclick={() => setSkip(skip.filter((x) => x !== id))}><Icon name="x" /></button>
              </span>
            {:else}
              <span class="none">none</span>
            {/each}
            <button class="skip-add" disabled={busy} onclick={openSkipPicker}><Icon name="plus" />{skip.length ? 'Another' : 'Choose playlists'}…</button>
          </div>
          {#if view.genres?.learning}
            <p class="note"><span class="spinner sm" aria-hidden="true"></span>Learning your playlists’ genres ({fmtCount(view.genres.done)} of {fmtCount(view.genres.total)} artists): suggestions fill in as it goes.</p>
          {/if}
          {#if tasks.length}
            <!-- Several at once: tick them (Shift-click for a run), then one playlist for them all, or leave them out. -->
            <div class="bulk">
              <label class="all" title={selected.length === tasks.length ? 'Untick them all' : 'Tick them all'}>
                <input
                  type="checkbox"
                  checked={selected.length === tasks.length}
                  indeterminate={selected.length > 0 && selected.length < tasks.length}
                  onchange={(e) => tickAll(e.currentTarget.checked)}
                />
                <span>{selected.length ? `${fmtCount(selected.length)} of ${fmtCount(tasks.length)} ticked` : 'Tick them all'}</span>
              </label>
              <span class="grow"></span>
              <button
                type="button"
                class="btn ghost sm bulk-put"
                disabled={!selected.length || busy}
                title="Put every ticked track into one playlist"
                aria-haspopup="menu"
                onclick={openBulkPicker}
              >
                <Icon name="list-plus" />{selected.length > 1 ? `Put these ${fmtCount(selected.length)} into…` : 'Put it into…'}
              </button>
              <button
                type="button"
                class="btn ghost sm"
                disabled={!selected.length || busy}
                title="Leave out every ticked track (they won’t come back; you can bring them back below)"
                onclick={() => leaveOut(selected.map((t) => t.id))}
              >
                <Icon name="x" />Leave {selected.length > 1 ? 'them' : 'it'} out
              </button>
            </div>
            <ul class="tasks">
              {#each tasks as t, i (t.id)}
                <li class={{ off: !ticked[t.id] }}>
                  <input type="checkbox" aria-label="Tick {t.title}" checked={Boolean(ticked[t.id])} onclick={(e) => tickClick(e, i, t)} />
                  {#if t.art}<img class="art" src={t.art} alt="" loading="lazy" referrerpolicy="no-referrer" />{:else}<span class="art ph"><Icon name="note" /></span>{/if}
                  <span class="what">
                    <b title={t.title}>{t.title}</b>
                    <small>{[t.artist, t.album, t.duration ? fmtTime(t.duration) : ''].filter(Boolean).join(' · ')}</small>
                    {#if t.trackId}<small class="lib">In your library, in no playlist</small>{/if}
                  </span>
                  <span class="dest">
                    <button type="button" class={['target', { empty: !choice[t.id] }]} onclick={(e) => openPicker(e, t)} aria-haspopup="menu">
                      {#if choice[t.id] && nameOf(choice[t.id])}
                        <PlaylistCover id={choice[t.id]} name={nameOf(choice[t.id])} size="mini" />
                        <span class="pl">{nameOf(choice[t.id])}</span>
                      {:else}
                        <Icon name="list-plus" /><span class="pl">Choose a playlist…</span>
                      {/if}
                      <Icon name="chevron-down" />
                    </button>
                    <small class={['why', t.suggestion && choice[t.id] === t.suggestion.playlistId ? t.suggestion.why : 'none']}>
                      {#if t.suggestion && choice[t.id] === t.suggestion.playlistId}
                        <Icon name={t.suggestion.why === 'artist' ? 'sparkles' : 'wave'} />{t.suggestion.note}
                      {:else if choice[t.id]}
                        Your choice
                      {:else if t.options.length}
                        {t.options.length === 1 ? 'One' : 'Several'} could fit: choose
                      {:else}
                        {t.genres ? `No playlist like it yet (${t.genres}): choose one` : 'No suggestion: choose one'}
                      {/if}
                    </small>
                  </span>
                  <span class="acts">
                    <a class="icon-btn xs" href="https://open.spotify.com/track/{t.id}" target="_blank" rel="noopener noreferrer" title="Open on Spotify"><Icon name="external" /></a>
                    <button class="icon-btn xs" title="Leave it out (it won’t come back)" aria-label="Leave out {t.title}" disabled={busy} onclick={() => leaveOut([t.id])}><Icon name="x" /></button>
                  </span>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="done"><Icon name="check" />Nothing waiting: every track from Spotify is in a playlist.</p>
          {/if}

          {#if view.dismissed.length}
            <button class="left-toggle" onclick={() => (showLeft = !showLeft)} aria-expanded={showLeft}>
              <Icon name={showLeft ? 'chevron-down' : 'chevron'} />Left out ({fmtCount(view.dismissed.length)})
            </button>
            {#if showLeft}
              <ul class="left">
                {#each view.dismissed as t (t.id)}
                  <li>
                    <span class="what"><b>{t.title}</b><small>{t.artist}</small></span>
                    <button class="btn ghost sm" disabled={busy} onclick={() => leaveOut([t.id], true)}>Bring back</button>
                  </li>
                {/each}
              </ul>
            {/if}
          {/if}
        {/if}
        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        <span class="count"
          >{tasks.length ? `${fmtCount(ready.length)} of ${plural(tasks.length, 'track')} ready` : ''}{noPlaylist > 0
            ? ` · ${fmtCount(noPlaylist)} ticked without a playlist yet`
            : ''}</span
        >
        <span class="grow"></span>
        <button class="btn ghost" onclick={close}>{tasks.length ? 'Later' : 'Close'}</button>
        {#if tasks.length}
          <button class="btn primary" disabled={busy || !ready.length} onclick={add}>
            {busy ? 'Adding…' : ready.length ? `Add ${plural(ready.length, 'track')}` : 'Add'}
          </button>
        {/if}
      </footer>
    </div>
    {#if picker}
      {#key picker}
        <MenuPanel items={picker.items} at={picker.at} search onpick={onPick} />
      {/key}
    {/if}
  {/if}
</dialog>

<style>
  .inbox-dialog {
    width: min(860px, calc(100vw - 24px));
  }
  .wrap {
    display: flex;
    flex-direction: column;
    max-height: calc(var(--room) - 34px);
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 20px 16px 8px 24px;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .logo {
    display: grid;
    color: #1ed760;
    font-size: 22px;
  }
  .sub {
    max-width: 72ch;
    margin: 6px 0 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .sub a {
    color: var(--accent-2);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .body {
    overflow-y: auto;
    padding: 4px 24px 8px;
  }
  .skip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 2px 0 10px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .skip-label {
    cursor: help;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 260px;
    padding: 2px 2px 2px 6px;
    border-radius: 999px;
    background: var(--panel-2);
    box-shadow: inset 0 0 0 1px var(--border);
    color: var(--text-2);
    white-space: nowrap;
  }
  .chip :global(.mosaic),
  .chip :global(.cover) {
    flex: none;
  }
  .chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chip-x {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    color: var(--text-3);
    font-size: 11px;
  }
  .chip-x:hover:not(:disabled) {
    background: var(--hover-strong);
    color: var(--text);
  }
  .none {
    font-style: italic;
  }
  .skip-add {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--accent-2);
    font-size: 12.5px;
    font-weight: 600;
  }
  .skip-add:hover:not(:disabled) {
    color: var(--text);
  }
  .note {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 6px 0 10px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  /* Several at once */
  .bulk {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    margin: 0 0 6px;
    padding: 6px 8px;
    border-radius: 10px;
    background: var(--panel-2);
  }
  .all {
    display: flex;
    align-items: center;
    gap: 12px;
    color: var(--text-2);
    font-size: 12.5px;
    cursor: pointer;
  }
  .bulk .grow {
    flex: 1;
  }
  .tasks,
  .left {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .tasks li {
    display: grid;
    grid-template-columns: auto 40px minmax(0, 1fr) minmax(0, 1.1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 8px;
    border-radius: 10px;
  }
  .tasks li:hover {
    background: var(--hover);
  }
  .tasks li.off .art,
  .tasks li.off .what {
    opacity: 0.55;
  }
  input[type='checkbox'] {
    accent-color: var(--accent);
  }
  .art {
    width: 40px;
    height: 40px;
    border-radius: 6px;
    object-fit: cover;
  }
  .ph {
    display: grid;
    place-items: center;
    background: var(--panel-2);
    color: var(--text-3);
  }
  .what {
    display: grid;
    min-width: 0;
  }
  .what b,
  .what small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .what b {
    font-size: 13.5px;
    font-weight: 600;
  }
  .what small {
    color: var(--text-3);
    font-size: 12px;
  }
  .what .lib {
    color: var(--warn);
  }
  .dest {
    display: grid;
    gap: 3px;
    min-width: 0;
  }
  .target {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: 34px;
    padding: 0 10px 0 7px;
    border-radius: 9px;
    background: var(--panel-2);
    box-shadow: inset 0 0 0 1px var(--border-2);
    color: var(--text);
    font-size: 13px;
    text-align: left;
  }
  .target:hover {
    background: var(--hover-strong);
  }
  .target.empty {
    color: var(--text-2);
    box-shadow: inset 0 0 0 1px var(--border-2), inset 0 0 0 999px rgb(245 181 68 / 0.05);
  }
  .target .pl {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .target > :global(svg:last-child) {
    flex: none;
    color: var(--text-3);
  }
  .why {
    display: flex;
    align-items: center;
    gap: 5px;
    overflow: hidden;
    color: var(--text-3);
    font-size: 11.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .why.artist :global(svg) {
    color: #1ed760;
  }
  .why.genre :global(svg) {
    color: var(--accent-2);
  }
  .acts {
    display: flex;
    gap: 2px;
  }
  .done {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 14px 0;
    color: var(--text-2);
  }
  .done > :global(svg) {
    color: #1ed760;
  }
  .left-toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-top: 14px;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 600;
  }
  .left li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 8px;
  }
  .state {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 28px 0;
    color: var(--text-2);
  }
  .spinner {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid rgb(255 255 255 / 0.12);
    border-top-color: var(--accent);
    animation: spin 0.8s linear infinite;
  }
  .spinner.sm {
    flex: none;
    width: 12px;
    height: 12px;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 12px 0 0;
    color: var(--danger);
    font-size: 13px;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
  }
  .count {
    color: var(--text-3);
    font-size: 12.5px;
  }
  .grow {
    flex: 1;
  }
  @media (max-width: 640px) {
    header {
      padding: 16px 10px 6px 16px;
    }
    .body {
      padding: 4px 12px 8px;
    }
    .tasks li {
      grid-template-columns: auto 40px minmax(0, 1fr) auto;
    }
    .dest {
      grid-column: 2 / -1;
    }
    .acts {
      grid-row: 1;
      grid-column: 4;
    }
    footer {
      padding: 12px 16px 14px;
    }
  }
</style>
