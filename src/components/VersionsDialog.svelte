<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui, openMenu, openFullPlayer } from '../lib/ui.svelte.js';
  import { api } from '../lib/api.js';
  import { store } from '../lib/store.svelte.js';
  import { player } from '../lib/player.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { undoable } from '../lib/undo.js';
  import { sourceMeta } from '../lib/sources.js';
  import { fmtAgo, fmtCount, fmtTime, playlistHref } from '../lib/util.js';
  import { VERSION_SOURCES as SOURCES, versionsOf } from '../lib/versions.svelte.js';
  import { playlistTargets, promptNewPlaylist, setUpSpotify } from '../lib/actions.js';

  /**
   * Other versions of a track (ui.versions: { trackId, playlistId }): live performances, acoustic
   * versions, demos, alternate takes, remixes and remasters, looked for on every source at once
   * (server/variants.js), grouped by kind: the studio ones first, then live, then the rest. Click one
   * to preview it; Add puts it in the playlist as a track of its own, right after the song (with
   * Undo). What's found is kept for an hour (versions.svelte.js): opening it again shows it at once.
   */
  const KINDS = {
    original: ['The original', 'Original'],
    acoustic: ['Acoustic', 'Acoustic'],
    demo: ['Demos', 'Demo'],
    alternate: ['Alternate takes', 'Alternate take'],
    remix: ['Remixes', 'Remix'],
    remaster: ['Remasters', 'Remaster'],
    edit: ['Edits', 'Edit'],
    live: ['Live', 'Live'],
    other: ['Other versions', 'Other'],
  };
  const KIND_ORDER = Object.keys(KINDS);
  const SOURCE_NAME = { local: 'Your music folder' };

  let dialog = $state();
  let entry = $state.raw(null); // what's found for the track (versionsOf): { at, sources: { [source]: { status, results, note, error } } }
  const bySource = $derived(entry?.sources ?? {});
  let kind = $state('all');
  let picked = $state(null);
  let autoplay = $state(false);
  let stream = $state(''); // a Bandcamp preview's audio
  let streamError = $state('');
  let added = $state(new Set()); // `${playlistId}|${key}` added from here

  const req = $derived(ui.versions);
  const track = $derived(req ? store.byId.get(req.trackId) : null);
  const list = $derived(req?.playlistId ? store.listById.get(req.playlistId) : null);
  const keyOf = (r) => `${r.source}:${r.id}`;

  $effect(() => {
    const r = ui.versions;
    if (!r) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      const t = store.byId.get(r.trackId);
      const again = entry && t && entry === versionsOf(t);
      if (!again) kind = 'all'; // (the same track again: as it was left)
      entry = t ? versionsOf(t) : null; // (what's kept, else every source at once; each shows as it comes)
      picked = null;
      if (!again) added = new Set(); // (what this window added, for this track: not another's)
      autoplay = false;
      stream = '';
      streamError = '';
      if (!dialog.open) dialog.showModal();
    });
  });

  /** Asks every source afresh (the server too). */
  function searchAgain() {
    if (!track) return;
    picked = null;
    entry = versionsOf(track, { fresh: true });
  }

  const all = $derived(SOURCES.flatMap((s) => bySource[s]?.results ?? []));
  const counts = $derived(Object.fromEntries(KIND_ORDER.map((k) => [k, all.filter((r) => r.kind === k).length])));
  const searching = $derived(SOURCES.some((s) => bySource[s]?.status === 'loading'));
  /** What's listed: the kind chosen (or all of them), grouped by kind. */
  const groups = $derived(
    KIND_ORDER.filter((k) => counts[k] && (kind === 'all' || kind === k)).map((k) => ({ kind: k, results: all.filter((r) => r.kind === k) })),
  );
  $effect(() => {
    if (kind !== 'all' && !counts[kind]) kind = 'all';
  });

  function sourceState(s) {
    const st = bySource[s];
    if (!st || st.status === 'loading') return 'looking…';
    if (st.status === 'error') return st.error;
    if (st.note === 'no-key') return 'needs the Spotify API key';
    if (st.note === 'no-folder') return 'no music folder';
    return st.results.length ? fmtCount(st.results.length) : 'none';
  }

  /** Shows one in the preview (playing it, when asked): the player pauses meanwhile. */
  async function show(r, play = true) {
    picked = r;
    autoplay = play;
    stream = '';
    streamError = '';
    if (play && !player.paused && player.currentId) player.toggle();
    if (!play || r.source !== 'bandcamp') return;
    try {
      const { stream: url } = await api(`/bandcamp/stream?url=${encodeURIComponent(r.link)}`);
      if (picked === r) stream = url;
    } catch (err) {
      if (picked === r) streamError = err.message;
    }
  }

  const inList = (r, playlistId) => {
    const l = playlistId ? store.listById.get(playlistId) : null;
    return Boolean(l && r.existing && l.ids.includes(r.existing.id));
  };
  const isAdded = (r, playlistId = req?.playlistId) => added.has(`${playlistId}|${keyOf(r)}`) || inList(r, playlistId);
  const shown = (r) => r.shown || r.title;

  /** Adds a version as a track of its own: to `playlistId` (after the song), or only to the library. Undoable. */
  async function add(r, playlistId = req?.playlistId ?? null) {
    const l = playlistId ? store.listById.get(playlistId) : null;
    const before = l ? [...l.ids] : null;
    try {
      const res = await store.addVariant({
        trackId: req.trackId,
        playlistId,
        variant: { source: r.source, link: r.link, title: r.title, artist: r.artist, album: r.album, seconds: r.seconds },
      });
      added = new Set([...added, `${playlistId}|${keyOf(r)}`]);
      if (res.created) r.existing = { id: res.id, title: r.title }; // (in the library now: kept for next time)
      // (As it's called in the library; with its kind when that's the song's own title: a live album's "Gamma".)
      const what = `“${r.title}”${r.title === track?.title ? ` (${KINDS[r.kind][1].toLowerCase()})` : ''}`;
      const where = l ? { text: l.name, href: playlistHref(l.id) } : null;
      const message = where
        ? res.added
          ? ['Added ', what, ' to “', where, '”']
          : [what, ' is already in “', where, '”']
        : res.created
          ? `Added ${what} to your library`
          : `${what} is already in your library`;
      if (!res.created && !res.added) return toast(message);
      undoable(message, async () => {
        if (res.created) {
          await store.deleteTracks([res.id]);
          r.existing = null;
        } else if (before) await store.setEntries(playlistId, before);
        added = new Set([...added].filter((k) => k !== `${playlistId}|${keyOf(r)}`));
      });
      return res;
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /** Another playlist (or a new one) for it. */
  function addTo(anchor, r) {
    openMenu(
      anchor,
      playlistTargets(async (target) => {
        if (target) return add(r, target);
        const res = await add(r, null); // (into the library, then a new playlist with it)
        if (res?.id) promptNewPlaylist({ trackIds: [res.id] });
      }),
      { search: true },
    );
  }

  function onclose() {
    const back = ui.versions?.back;
    ui.versions = null;
    picked = null; // (stops a preview)
    stream = '';
    if (back && player.currentId) openFullPlayer(); // (opened from the full-screen player: back to it)
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="versions" aria-label="Other versions" {onclose} onclick={(e) => e.target === dialog && dialog.close()}>
  {#if req}
    <div class="wrap">
      <header>
        <div class="head">
          <h2><span class="logo"><Icon name="versions" /></span>Other versions</h2>
          {#if track}
            <p class="sub">Live, acoustic, demos, alternate takes, remixes and remasters of <b>{track.title}</b>{track.artist ? ` · ${track.artist}` : ''}</p>
          {/if}
        </div>
        <button class="icon-btn" aria-label="Close" onclick={() => dialog.close()}><Icon name="x" /></button>
      </header>

      <div class="sources" aria-live="polite">
        {#each SOURCES as s (s)}
          {@render sourceChip(s)}
        {/each}
      </div>

      {#if all.length}
        <div class="kinds" role="tablist" aria-label="Kinds of version">
          <button role="tab" aria-selected={kind === 'all'} class={['kind', { on: kind === 'all' }]} onclick={() => (kind = 'all')}>All <span>{fmtCount(all.length)}</span></button>
          {#each KIND_ORDER.filter((k) => counts[k]) as k (k)}
            <button role="tab" aria-selected={kind === k} class={['kind', { on: kind === k }]} onclick={() => (kind = k)}>{KINDS[k][0]} <span>{fmtCount(counts[k])}</span></button>
          {/each}
        </div>
      {/if}

      <div class="body">
        <div class={['results', { loading: searching && !all.length }]}>
          {#if !all.length && searching}
            <p class="msg">Looking for other versions…</p>
          {:else if !all.length}
            <p class="msg">
              No other versions found. A search only finds what’s named as a version (“Live”, “Demo”, “Remix”…), by the same artist.
            </p>
          {/if}
          {#each groups as g (g.kind)}
            <section class={['grp', g.kind]} aria-label={KINDS[g.kind][0]}>
            <h3 class="group">{KINDS[g.kind][0]} <span>{fmtCount(g.results.length)}</span></h3>
            {#each g.results as r (keyOf(r))}
              {const m = $derived(sourceMeta(r.source))}
              <div class={['result', { on: picked && keyOf(picked) === keyOf(r) }]}>
                <button class="pick" onclick={() => show(r)} title="Preview it">
                  <span class={['thumb', r.source]}>
                    {#if r.thumb}<img src={r.thumb} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={(e) => e.currentTarget.remove()} />{:else}<span class="ph" style:--c={m.color}><Icon name={m.icon} /></span>{/if}
                    {#if r.seconds}<span class="len">{fmtTime(r.seconds)}</span>{/if}
                    <span class="play"><Icon name="play" /></span>
                  </span>
                  <span class="meta">
                    <span class="title">{shown(r)}</span>
                    <span class="channel">{[r.source === 'youtube' ? r.channel : r.artist, r.album].filter(Boolean).join(' · ') || '—'}</span>
                    <span class="badges">
                      <span class="from" style:--c={m.color} title={SOURCE_NAME[r.source] ?? m.label}><Icon name={m.icon} />{SOURCE_NAME[r.source] ?? m.label}</span>
                      {#if r.existing}<span class="badge used" title="Already in your library as “{r.existing.title}”">In your library</span>{/if}
                    </span>
                  </span>
                </button>
                {#if isAdded(r)}
                  <span class="done" title={list ? `In “${list.name}”` : 'Added'}><Icon name="check" /></span>
                {:else}
                  <button
                    class="icon-btn sm add"
                    title={list ? `Add to “${list.name}”, after the song` : 'Add to a playlist…'}
                    aria-label={list ? `Add ${shown(r)} to ${list.name}` : `Add ${shown(r)} to a playlist`}
                    onclick={(e) => (list ? add(r) : addTo(e.currentTarget, r))}><Icon name="plus" /></button
                  >
                {/if}
              </div>
            {/each}
            </section>
          {/each}
        </div>

        <aside class="preview">
          {#if picked}
            {@render previewOf(picked)}
          {:else}
            <div class="empty"><Icon name="versions" /><span>Pick a version to hear it here</span></div>
          {/if}
        </aside>
      </div>

      <footer class={{ picked }}>
        <span class="hint"
          >{#if searching}Still looking on some sources…{:else if entry}Found {fmtAgo(new Date(entry.at).toISOString())} ·
            <button class="linklike" onclick={searchAgain} title="Ask every source again">Search again</button>{/if}</span
        >
        {#if picked}
          <button class="btn ghost" onclick={(e) => addTo(e.currentTarget, picked)}>Add to…</button>
          {#if list}
            <button class="btn primary" disabled={isAdded(picked)} onclick={() => add(picked)}>{isAdded(picked) ? `In “${list.name}”` : `Add to “${list.name}”`}</button>
          {/if}
        {:else}
          <button class="btn ghost" onclick={() => dialog.close()}>Close</button>
        {/if}
      </footer>
    </div>
  {/if}
</dialog>

{#snippet sourceChip(s)}
  {const m = $derived(sourceMeta(s))}
  {const st = $derived(bySource[s])}
  <span class={['srcstate', `is-${st?.status ?? 'loading'}`, { 'is-none': st?.status === 'done' && !st.results.length }]} style:--c={m.color} title={st?.error ?? ''}>
    <Icon name={m.icon} />
    <span>{SOURCE_NAME[s] ?? m.label}</span>
    {#if st?.note === 'no-key'}
      <button class="linklike" onclick={() => setUpSpotify('key')}>needs the API key</button>
    {:else}
      <b>{sourceState(s)}</b>
    {/if}
  </span>
{/snippet}

{#snippet previewOf(p)}
  {#if p.source === 'spotify'}
    {#key p.id}
      <!-- Spotify's own player (full track if you're logged in to Spotify in this browser). -->
      <iframe
        class="spotify-player"
        src="https://open.spotify.com/embed/track/{p.id}?utm_source=generator"
        title={p.title}
        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
        loading="lazy"
      ></iframe>
    {/key}
  {:else if p.source === 'youtube'}
    {#key `${p.id}:${autoplay}`}
      <div class="player">
        <iframe
          src="https://www.youtube-nocookie.com/embed/{p.id}?rel=0&autoplay={autoplay ? 1 : 0}"
          title={p.title}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowfullscreen
          referrerpolicy="strict-origin-when-cross-origin"
        ></iframe>
      </div>
    {/key}
  {:else}
    <div class="art">
      {#if p.thumb}<img src={p.thumb.replace(/_3\.jpg$/, '_10.jpg')} alt="" referrerpolicy="no-referrer" />{:else}<span class="ph big"><Icon name={sourceMeta(p.source).icon} /></span>{/if}
    </div>
    {#if p.source === 'local'}
      {#key p.id}
        <!-- svelte-ignore a11y_media_has_caption -->
        <audio class="audio" src="/api/music-file?path={encodeURIComponent(p.link)}" controls {@attach (el) => void (autoplay && el.play().catch(() => {}))}></audio>
      {/key}
    {:else if stream}
      <!-- svelte-ignore a11y_media_has_caption -->
      <audio class="audio" src={stream} controls {@attach (el) => void el.play().catch(() => {})}></audio>
    {:else if streamError}
      <p class="pmeta warn">Can’t preview this one here ({streamError}).</p>
    {:else}
      <p class="pmeta">Loading…</p>
    {/if}
  {/if}
  <p class="ptitle">{shown(p)}</p>
  <p class="pmeta">
    {[p.source === 'youtube' ? p.channel : p.artist, p.album].filter(Boolean).join(' · ')}{p.seconds ? ` · ${fmtTime(p.seconds)}` : ''}
    {#if p.source === 'local'}
      · <span class="path" title={p.link}>{p.link}</span>
    {:else}
      · <a href={p.link} target="_blank" rel="noopener noreferrer">Open on {sourceMeta(p.source).label} <Icon name="external" /></a>
    {/if}
  </p>
  <p class="pmeta kindline">{KINDS[p.kind][1]}{p.existing ? ` · already in your library as “${p.existing.title}”` : ''}</p>
{/snippet}

<style>
  .versions {
    width: min(1040px, calc(100vw - 24px));
    height: min(760px, calc(var(--room) - 32px));
  }
  .wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 18px 16px 6px 24px;
  }
  .head {
    min-width: 0;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 4px 0 0;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .logo {
    display: grid;
    color: var(--accent-2);
    font-size: 21px;
  }
  .sub {
    margin: 4px 0 0;
    color: var(--text-2);
    font-size: 13px;
  }
  .sub b {
    color: var(--text);
    font-weight: 600;
  }
  .sources {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px 24px 4px;
  }
  .srcstate {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px 3px 8px;
    border-radius: 999px;
    background: rgb(255 255 255 / 0.05);
    color: var(--text-2);
    font-size: 12px;
  }
  .srcstate > :global(svg) {
    color: var(--c);
    font-size: 13px;
  }
  .srcstate b {
    color: var(--text);
    font-weight: 600;
  }
  .srcstate.is-loading b {
    color: var(--text-3);
    font-weight: 500;
  }
  .srcstate.is-loading > :global(svg) {
    animation: pulse 1.4s ease-in-out infinite;
  }
  .srcstate.is-none b,
  .srcstate.is-error b {
    color: var(--text-3);
    font-weight: 500;
  }
  .srcstate.is-error b {
    max-width: 260px;
    overflow: hidden;
    color: var(--warn);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }
  .linklike {
    padding: 0;
    color: var(--accent-2);
    font: inherit;
    font-weight: 600;
  }
  .kinds {
    display: flex;
    gap: 6px;
    padding: 8px 24px 10px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .kind {
    flex: none;
    padding: 5px 12px;
    border-radius: 999px;
    background: rgb(255 255 255 / 0.07);
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 600;
  }
  .kind span {
    margin-left: 2px;
    color: var(--text-3);
    font-weight: 500;
  }
  .kind:hover {
    background: rgb(255 255 255 / 0.11);
    color: var(--text);
  }
  .kind.on {
    background: var(--text);
    color: #111;
  }
  .kind.on span {
    color: #555;
  }

  .body {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) minmax(0, 380px);
    gap: 16px;
    min-height: 0;
    padding: 0 24px;
  }
  .results {
    min-height: 0;
    overflow-y: auto;
    padding-right: 4px;
  }
  /* Each kind in a box of its own (its heading stays in view while you scroll through it). */
  .grp {
    --grp: color-mix(in srgb, var(--panel), white 3%);
    margin-bottom: 10px;
    padding: 0 4px 4px;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--grp);
  }
  .grp.live {
    --grp: color-mix(in srgb, var(--panel), rgb(139 123 255) 5%);
    border-color: rgb(139 123 255 / 0.14);
  }
  .grp.other {
    --grp: var(--panel);
    border-style: dashed;
  }
  .group {
    position: sticky;
    top: 0;
    z-index: 1;
    margin: 0;
    padding: 10px 8px 6px;
    border-radius: 14px 14px 0 0;
    background: var(--grp);
    color: var(--text-3);
    font-size: 11.5px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .group span {
    margin-left: 4px;
    font-weight: 500;
    letter-spacing: 0;
  }
  .result {
    display: flex;
    align-items: center;
    gap: 6px;
    padding-right: 6px;
    border-radius: 12px;
    transition: background 0.1s;
  }
  .result:hover {
    background: var(--hover);
  }
  .result.on {
    background: rgb(139 123 255 / 0.14);
    box-shadow: inset 0 0 0 1px rgb(139 123 255 / 0.35);
  }
  .pick {
    display: flex;
    flex: 1;
    gap: 12px;
    min-width: 0;
    padding: 6px;
    text-align: left;
  }
  .thumb {
    position: relative;
    flex: none;
    width: 112px;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: 8px;
    background: var(--panel-2);
  }
  .thumb.spotify,
  .thumb.bandcamp,
  .thumb.local {
    width: 63px;
    aspect-ratio: 1;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .ph {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    color: var(--c, var(--text-3));
    font-size: 20px;
  }
  .ph.big {
    font-size: 44px;
    color: var(--text-3);
  }
  .len {
    position: absolute;
    right: 4px;
    bottom: 4px;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgb(0 0 0 / 0.8);
    color: #fff;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .play {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.35);
    color: #fff;
    font-size: 20px;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .pick:hover .play,
  .pick:focus-visible .play {
    opacity: 1;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    padding-top: 1px;
  }
  .title {
    display: -webkit-box;
    overflow: hidden;
    color: var(--text);
    font-size: 13.5px;
    font-weight: 500;
    line-height: 1.35;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .channel {
    overflow: hidden;
    color: var(--text-3);
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .from {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--text-3);
    font-size: 11.5px;
  }
  .from > :global(svg) {
    color: var(--c);
    font-size: 12px;
  }
  .badge {
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
  }
  .badge.used {
    background: rgb(245 181 68 / 0.12);
    color: var(--warn);
  }
  .add {
    flex: none;
  }
  .done {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    color: #4ade80;
  }

  .preview {
    min-height: 0;
    overflow-y: auto;
  }
  .player {
    overflow: hidden;
    border-radius: 12px;
    background: #000;
    aspect-ratio: 16 / 9;
  }
  .player iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
  }
  .spotify-player {
    display: block;
    width: 100%;
    height: 152px;
    border: 0;
    border-radius: 12px;
  }
  .art {
    overflow: hidden;
    aspect-ratio: 1;
    max-height: 260px;
    margin: 0 auto;
    border-radius: 12px;
    background: var(--panel-2);
  }
  .art img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .audio {
    display: block;
    width: 100%;
    margin-top: 10px;
    color-scheme: dark;
  }
  .ptitle {
    margin: 12px 0 4px;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.4;
  }
  .pmeta {
    margin: 0;
    color: var(--text-3);
    font-size: 12.5px;
    overflow-wrap: anywhere;
  }
  .pmeta a {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--accent-2);
  }
  .pmeta.warn {
    margin-top: 10px;
    color: var(--warn);
  }
  .kindline {
    margin-top: 6px;
  }
  .path {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
  }
  .empty {
    display: grid;
    place-items: center;
    gap: 10px;
    aspect-ratio: 16 / 9;
    border-radius: 12px;
    border: 1px dashed var(--border-2);
    color: var(--text-3);
    font-size: 13px;
    text-align: center;
  }
  .empty :global(svg) {
    font-size: 28px;
  }
  .msg {
    margin: 8px 6px;
    color: var(--text-3);
    font-size: 13px;
    line-height: 1.5;
  }

  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
    margin-top: 12px;
  }
  .hint {
    flex: 1;
    color: var(--text-3);
    font-size: 12px;
  }

  @media (max-width: 760px) {
    header {
      padding: 14px 10px 4px 16px;
    }
    .sources,
    .kinds {
      padding-inline: 16px;
    }
    .sources {
      flex-wrap: nowrap;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .srcstate {
      flex: none;
    }
    .body {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(0, 1fr);
      padding: 0 12px;
    }
    .preview {
      order: -1;
      max-height: 42vh;
    }
    .preview:has(.empty) {
      display: none;
    }
    .art {
      max-height: 120px;
      max-width: 120px;
    }
    .thumb {
      width: 96px;
    }
    .add {
      width: 40px;
      height: 40px;
    }
    footer {
      padding: 12px 16px 16px;
    }
    footer.picked .hint {
      display: none;
    }
  }
</style>
