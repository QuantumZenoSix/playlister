<script module>
  /** When each synced playlist was last checked on opening (Hero comes and goes with the page). */
  const lastChecked = new Map();
</script>

<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import Cover from './Cover.svelte';
  import PlaylistCover from './PlaylistCover.svelte';
  import SearchBox from './SearchBox.svelte';
  import InlineName from './InlineName.svelte';
  import ArtistArt from './ArtistArt.svelte';
  import ArtistLinks from './ArtistLinks.svelte';
  import TrackArt from './TrackArt.svelte';
  import { albumHref, nameKey, spotifySearch } from '../lib/names.js';
  import { store } from '../lib/store.svelte.js';
  import { api } from '../lib/api.js';
  import { player, isPlayable, spotifyPlayback } from '../lib/player.svelte.js';
  import { sourceMeta } from '../lib/sources.js';
  import { fmtCount, fmtLong, fmtWait } from '../lib/util.js';
  import { openAddMenu, openLibraryMenu, openPlaylistMenu, openShare, saveName } from '../lib/actions.js';
  import { ui } from '../lib/ui.svelte.js';
  import { touchInput } from '../lib/input.js';
  import { quiet } from '../lib/quiet.svelte.js';
  import { linkCheck, summary as checkSummary } from '../lib/linkcheck.svelte.js';
  import { albumOf } from '../lib/covers.js';
  import { toast } from '../lib/toast.svelte.js';
  import { copies } from '../lib/copies.svelte.js';
  import { spotifyNow } from '../lib/spotifynow.svelte.js';

  /** Spotify Sync (server/spotifysync.js): this playlist's, if it's synced. */
  const synced = $derived(store.currentList ? (store.info.spotifySync?.playlists?.[store.currentList.id] ?? null) : null);
  const syncPaused = $derived(Boolean(store.info.spotifySync?.paused));
  // Opening a synced playlist checks Spotify for it (its list of playlists can lag behind what was
  // just added there): at most every two minutes each (lastChecked: kept while you go elsewhere).
  $effect(() => {
    const id = store.currentList?.id;
    if (!id || !synced || syncPaused || Date.now() - (lastChecked.get(id) ?? 0) < 120_000) return;
    lastChecked.set(id, Date.now());
    api('/sync/now', { method: 'POST', body: { playlistId: id }, background: true })
      .then(() => store.refresh())
      .catch(() => {});
  });

  /** The playlist's shared page (server/sharing.js), if it's shared. */
  const sharedAt = $derived(store.currentList ? (store.info.sharing?.pages?.[store.currentList.id] ?? null) : null);

  const view = $derived(store.view);
  const base = $derived(store.baseTracks);

  // ── An artist's or album's page (All tracks narrowed to it: see names.js) ──
  const named = $derived(store.named);
  /** The album's cover: its first track with one. */
  const albumCover = $derived(named?.album ? (base.find((t) => t.cover) ?? base[0] ?? { album: named.album, title: named.album }) : null);
  /** Who the album is by: the artist it was opened for, else the artists on it (each once, by their first artist). */
  const albumBy = $derived.by(() => {
    if (!named?.album) return [];
    if (named.artist) return [named.artist];
    const seen = new Map();
    for (const t of base) {
      const a = store.artists.first(t.artist);
      if (a && !seen.has(nameKey(a))) seen.set(nameKey(a), a);
    }
    return [...seen.values()];
  });
  /**
   * Tracks on an album of the same name by other artists: a soundtrack's or compilation's other
   * artists, or another band's album of that name. One click shows them all.
   */
  const otherArtists = $derived.by(() => {
    if (!named?.album || !named.artist) return [];
    const key = nameKey(named.album);
    const by = store.artists.matcher(named.artist);
    return store.tracks.filter((t) => nameKey(t.album) === key && !by(t.artist));
  });
  /** On Spotify: the page of a track's artist or album here (one linked to Spotify), else a Spotify search. */
  const spotifyPage = $derived.by(() => {
    if (!named) return null;
    if (named.album) {
      const t = base.find((x) => x.spotify);
      return t ? `/api/go/spotify/album/${encodeURIComponent(t.id)}` : spotifySearch(`${named.album} ${named.artist}`, 'albums');
    }
    const t = base.find((x) => x.spotify && nameKey(store.artists.first(x.artist)) === nameKey(named.artist));
    return t ? `/api/go/spotify/artist/${encodeURIComponent(t.id)}` : spotifySearch(named.artist, 'artists');
  });
  const brokenLocal = $derived(base.filter((t) => t.local && t.local_status !== 'ok').length);
  const length = $derived.by(() => {
    let total = 0;
    let unknown = 0;
    for (const t of base) {
      const d = Number(t.duration);
      if (d > 0) total += d;
      else unknown++;
    }
    return { total, unknown };
  });
  const firstPlayable = $derived(store.visible.find((r) => isPlayable(r.t))?.t);
  const playingHere = $derived(player.currentId !== null && store.visible.some((r) => r.t.id === player.currentId));
  const stats = $derived(
    store.sources.map((s) => ({
      s,
      meta: sourceMeta(s),
      count: base.filter((t) => t[s]).length,
      off: Boolean(store.filters[s]),
    })),
  );

  // Tracks in this playlist with nothing to play get YouTube links (clear matches) in the background.
  $effect(() => {
    if (store.currentList) quiet.consider(store.currentList);
  });
  // Local files on a network share: copy the ones in the playlist you're looking at soon.
  let copiesAsked = null;
  $effect(() => {
    const list = store.currentList;
    if (!list || !copies.on || list.id === copiesAsked) return;
    copiesAsked = list.id;
    untrack(() => copies.prioritize(list.ids.map((id) => store.byId.get(id)), 1));
  });
  // The covers in the header: each plays the first track of its album in this playlist (or the
  // album's first that can play), and the playlist carries on from there.
  const firstOfAlbum = (url) => {
    const tracks = store.baseTracks;
    const t = tracks.find((x) => x.cover === url);
    if (!t) return -1;
    const key = albumOf(t);
    return key ? tracks.findIndex((x) => albumOf(x) === key) : tracks.indexOf(t);
  };
  function playCover(url) {
    const tracks = store.baseTracks;
    const first = firstOfAlbum(url);
    if (first < 0) return;
    const key = albumOf(tracks[first]);
    const at = tracks.findIndex((x, i) => i >= first && (key ? albumOf(x) === key : i === first) && isPlayable(x));
    if (at < 0) return toast(`Nothing to play for “${tracks[first].album || tracks[first].title}” yet: add a local file or a link`, 'error');
    player.play(tracks[at], tracks, { index: at, label: store.currentList.name, playlistId: store.currentList.id });
  }
  function coverTip(url) {
    const t = store.baseTracks[firstOfAlbum(url)];
    return t ? `Play ${t.album ? `“${t.album}”` : 'this'} from “${t.title}”` : '';
  }
  const q = $derived(quiet.progress?.playlistId === store.currentList?.id ? quiet.progress : null);
  let hidden = $state(null); // a finished run's note fades after a while
  $effect(() => {
    if (!q || q.status === 'running') return;
    const id = q.id;
    const t = setTimeout(() => (hidden = id), q.status === 'error' ? 8000 : 10_000);
    return () => clearTimeout(t);
  });
  const note = $derived(q && hidden !== q.id && (q.total || q.checking || q.status === 'error') ? q : null);
  const tracksWord = (n) => `${fmtCount(n)} ${n === 1 ? 'track' : 'tracks'}`;
  const linksWord = (n) => `${fmtCount(n)} ${n === 1 ? 'link' : 'links'}`;

  // ⋯ → Check links: how it goes, and how it went (for a while).
  const lc = $derived(linkCheck.progress?.playlistId === store.currentList?.id ? linkCheck.progress : null);
  let lcHidden = $state(null);
  $effect(() => {
    if (!lc || lc.status === 'running') return;
    const id = lc.id;
    const t = setTimeout(() => (lcHidden = id), lc.broken ? 30_000 : 12_000);
    return () => clearTimeout(t);
  });
  const checkNote = $derived(lc && lcHidden !== lc.id ? lc : null);
  // (When Spotify only plays previews here, tracks only it plays count as having nothing to play.)
  const nothing = $derived(spotifyPlayback.previews ? 'with nothing to play in full' : 'with nothing to play');

  function playAll() {
    if (playingHere) player.toggle();
    else if (firstPlayable) player.play(firstPlayable);
  }

  const onlyOn = $derived(stats.filter((x) => !x.off).length === 1);
  const filterTitle = (label, off) =>
    off
      ? `Show the tracks on ${label} again`
      : onlyOn
        ? `Showing every track on ${label}. Click to switch it off too: then only tracks with no source show`
        : `Hide the tracks on ${label} (every track with a ${label} link)`;
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section
  class="hero"
  style:--h={store.viewHue}
  oncontextmenu={(e) => {
    if (e.target.closest('button, a, input')) return;
    if (store.currentList) openPlaylistMenu(e, store.currentList.id);
    else if (view.kind === 'all') openLibraryMenu(e);
  }}
>
  <div class="top">
    {#if !store.loaded}
      <span class="skel skel-cover" aria-hidden="true"></span>
      <div class="info" aria-busy="true" aria-label="Loading your library">
        <div class="eyebrow">{view.kind === 'playlist' ? 'Playlist' : 'Library'}</div>
        <span class="skel skel-title"></span>
        <span class="skel skel-meta"></span>
      </div>
    {:else if view.kind === 'playlist'}
      <PlaylistCover id={store.currentList?.id} name={store.viewTitle} size="lg" onpick={store.currentList ? playCover : null} tip={coverTip} />
    {:else if named?.album}
      <span class="album-art"><TrackArt track={albumCover} size={320} /></span>
    {:else if named}
      <ArtistArt name={named.artist} title={base[0]?.title ?? ''} size="lg" />
    {:else}
      <Cover size="lg" h={store.viewHue} icon="library" />
    {/if}
    {#if store.loaded}
    <div class="info">
      <div class="eyebrow">
        {#if named}<a class="up" href="#/all" title="All tracks">Library</a><span class="crumb">›</span>{named.album ? 'Album' : 'Artist'}{:else}{view.kind ===
          'playlist'
            ? 'Playlist'
            : 'Library'}{/if}
      </div>
      {#if store.currentList && ui.renaming?.where === 'hero' && ui.renaming.id === store.currentList.id}
        <h1>
          <InlineName
            class="title-edit"
            value={store.currentList.name}
            label="Playlist name"
            onsave={(name) => saveName('playlist', store.currentList.id, name)}
            oncancel={() => (ui.renaming = null)}
          />
        </h1>
      {:else if store.currentList}
        <!-- (A long name, a smaller size. A tap on a touch screen doesn't rename: ⋯ → Rename… does.) -->
        <h1 class={{ long: store.viewTitle.length > 24 }}>
          <button
            class="title-btn"
            title="Rename (click to edit)"
            onclick={() => !touchInput() && (ui.renaming = { kind: 'playlist', id: store.currentList.id, where: 'hero' })}
            >{store.viewTitle}</button
          >
        </h1>
      {:else}
        <h1 class={{ long: named && store.viewTitle.length > 24 }}>{store.viewTitle}</h1>
      {/if}
      {#if store.currentList?.description}<p class="desc">{store.currentList.description}</p>{/if}
      <div class="meta">
        {#if albumBy.length}
          <span class="by"
            >by {#if albumBy.length <= 3}<ArtistLinks field={albumBy.join(', ')} />{:else}{fmtCount(albumBy.length)} artists{/if}</span
          ><span class="dot">•</span>
        {/if}
        <span>{fmtCount(base.length)} {base.length === 1 ? 'track' : 'tracks'}</span>
        {#if length.total}
          <span class="dot">•</span>
          <span title={length.unknown ? `${fmtCount(length.unknown)} without a length yet` : 'Total length'}>
            {length.unknown ? 'over ' : ''}{fmtLong(length.total)}
          </span>
        {/if}
        {#if view.kind === 'all' && !named && store.lists.length}
          <span class="dot">•</span><span>{store.lists.length} playlists</span>
        {/if}
        {#if otherArtists.length}
          <span class="dot">•</span>
          <a class="more" href={albumHref(named.album)} title="Every track on an album named “{named.album}”: a soundtrack or compilation’s other artists, or another artist’s album of that name"
            >{fmtCount(otherArtists.length)} more by other artists</a
          >
        {/if}
        {#if spotifyPage}
          <span class="dot">•</span>
          <a class="more ext" href={spotifyPage} target="_blank" rel="noopener noreferrer" title="Open on Spotify"><Icon name="spotify" />Spotify</a>
        {/if}
        {#if brokenLocal}
          <span class="dot">•</span>
          <span class="warn"><Icon name="alert" />{brokenLocal} local {brokenLocal === 1 ? 'file' : 'files'} not found</span>
        {/if}
        {#if synced}
          <span class="dot">•</span>
          <button
            type="button"
            class={['more', 'synced', { warn: synced.held || syncPaused }]}
            title={syncPaused ? 'Spotify Sync is paused (Home says why)' : synced.held ? 'Waiting for your OK: see Home' : 'Kept the same here and on Spotify (Settings → Spotify Sync)'}
            onclick={() => (ui.settings = { section: 'sync' })}
          >
            <Icon name="sync" />{syncPaused ? 'Sync paused' : synced.held ? 'Sync waiting for your OK' : 'Synced with Spotify'}
          </button>
        {/if}
      </div>
    </div>
    {/if}
  </div>

  <div class="actionbar">
    {#if firstPlayable || playingHere}
      <button
        class="play"
        onclick={playAll}
        title={playingHere && !player.paused ? 'Pause' : 'Play'}
        aria-label={playingHere && !player.paused ? 'Pause' : 'Play'}
      >
        <Icon name={playingHere && !player.paused ? 'pause' : 'play'} />
      </button>
    {/if}

    {#if base.length}
      <!-- Each source is on (its tracks show) or off (every track that has it is hidden). -->
      <div class="stats" role="group" aria-label="Show tracks by source">
        {#each stats as { s, meta, count, off } (s)}
          <button
            class={['stat', { off }]}
            style:--c={meta.color}
            aria-pressed={!off}
            title={filterTitle(meta.label, off)}
            onclick={() => store.toggleSource(s)}
          >
            <Icon name={meta.icon} />
            <span>{meta.label}</span>
            <b>{fmtCount(count)}</b>
          </button>
        {/each}
      </div>
    {/if}

    <span class="spacer"></span>

    <!-- Find, Add track and ⋯ stay together: the search box gives way first, then they wrap as one. -->
    <div class="tools">
      <SearchBox />

      {#if view.kind === 'all' || store.currentList}
        <button
          class="btn ghost add"
          onclick={(e) => openAddMenu(e.currentTarget, store.currentList?.id ?? null)}
          onpointerenter={() => spotifyNow.refresh()}
          title={store.currentList ? 'Add a track to this playlist' : 'Add a track to your library'}
        >
          <Icon name="plus" /><span>Add track</span><span class="caret"><Icon name="chevron-down" /></span>
        </button>
        {#if store.currentList}
          <button
            class={['icon-btn', 'share-btn', { shared: sharedAt }]}
            title={sharedAt ? `Shared: ${sharedAt}` : 'Share this playlist as a web page'}
            aria-label={sharedAt ? 'Shared: manage its page' : 'Share this playlist'}
            onclick={() => openShare(store.currentList.id)}
          >
            <Icon name="share" />
          </button>
        {/if}
        <button
          class="icon-btn options"
          title={store.currentList ? 'Playlist options' : 'Library options'}
          aria-label={store.currentList ? 'Playlist options' : 'Library options'}
          onclick={(e) => (store.currentList ? openPlaylistMenu(e.currentTarget, store.currentList.id) : openLibraryMenu(e.currentTarget))}
        >
          <Icon name="more" />
        </button>
      {/if}
    </div>
  </div>

  {#if note}
    <p class={['quiet', note.status]} role="status" style:--c={note.linked || !note.copied ? sourceMeta('youtube').color : 'var(--accent)'}>
      <Icon name={note.linked || !note.copied ? 'youtube' : 'link'} />
      <span>
        {#if note.status === 'error'}
          Couldn’t look for YouTube links: {note.error}
        {:else if note.status === 'running' && note.waiting}
          Auto-linking tracks {nothing} via YouTube · paused: {note.waiting.service} asked Playlister to slow down, resuming in
          {fmtWait(note.waiting.seconds)}
        {:else if note.status === 'running' && !note.total}
          Checking whether Spotify plays the {tracksWord(note.checking + note.checked)} that only {note.checking + note.checked === 1 ? 'has' : 'have'} a Spotify link, to auto-link any it
          won’t via YouTube · {fmtCount(note.checked)} checked
        {:else if note.status === 'running'}
          Auto-linking {tracksWord(note.total)} {nothing} via YouTube (clear matches only) · {fmtCount(note.done)}/{fmtCount(
            note.total,
          )}{note.linked ? ` · ${fmtCount(note.linked)} linked` : ''}{note.copied
            ? ` · ${fmtCount(note.copied)} from other copies in your library`
            : ''}{note.checking
            ? ` · checking Spotify for ${fmtCount(note.checking)} more`
            : ''}
        {:else if note.linked || note.copied}
          Linked {fmtCount(note.linked + note.copied)} of {tracksWord(note.total)} {nothing}{note.copied
            ? `: ${fmtCount(note.copied)} from another copy of the same song in your library${note.linked ? `, ${fmtCount(note.linked)} to YouTube` : ''}`
            : ' to YouTube'}.{note.linked + note.copied < note.total ? ' For the rest, ⋯ → Auto-link YouTube… lets you review the unsure matches.' : ''}
        {:else}
          No clear YouTube matches for the {tracksWord(note.total)} {nothing}. ⋯ → Auto-link YouTube… lets you review the
          unsure ones.
        {/if}
      </span>
    </p>
  {/if}
  {#if checkNote}
    <p class={['quiet', 'check', checkNote.status]} role="status" style:--c={checkNote.broken && checkNote.replaced < checkNote.broken ? 'var(--warn)' : 'var(--accent-2)'}>
      <Icon name="pulse" />
      <span>
        {#if checkNote.status === 'running'}
          Checking the links of {tracksWord(checkNote.tracks)} · {fmtCount(checkNote.done)}/{fmtCount(checkNote.total)}{checkNote.broken
            ? ` · ${fmtCount(checkNote.broken)} stopped working${checkNote.replaced ? `, ${fmtCount(checkNote.replaced)} replaced` : ''}`
            : ''}{#if checkNote.waiting}
            · {checkNote.waiting.why === 'burst'
              ? `${checkNote.waiting.service} said several in a row don’t play, which can mean it’s turning Playlister away: checking again in ${fmtWait(checkNote.waiting.seconds)}`
              : `paused: ${checkNote.waiting.service} asked Playlister to slow down, resuming in ${fmtWait(checkNote.waiting.seconds)}`}{/if}
          <button class="link-btn" onclick={() => linkCheck.cancel()} title="Stop checking (what’s been found stays)">Stop</button>
        {:else if checkNote.status === 'cancelled'}
          Stopped checking links: {fmtCount(checkNote.done - checkNote.recent)} of {linksWord(checkNote.total - checkNote.recent)} checked{checkNote.broken ? `, ${fmtCount(checkNote.broken)} stopped working` : ''}.
        {:else if checkNote.done - checkNote.recent <= 0}
          All {linksWord(checkNote.links)} were checked in the last day, so not again yet. Home lists any that stopped working.
        {:else}
          Checked {linksWord(checkNote.done - checkNote.recent)}{checkNote.recent
            ? ` (the other ${fmtCount(checkNote.recent)} were checked in the last day)`
            : ''}: {checkSummary(checkNote)}.{#if checkNote.broken}
            <a class="link-btn" href="#/">See them on Home</a>{/if}
        {/if}
      </span>
    </p>
  {/if}
</section>

<style>
  .hero {
    margin-top: calc(-1 * var(--topbar-h));
    padding: calc(var(--topbar-h) + 28px) 32px 20px;
    background:
      radial-gradient(70% 120% at 0% 0%, hsl(var(--h) 75% 45% / 0.36), transparent 62%),
      radial-gradient(50% 90% at 80% 0%, hsl(calc(var(--h) + 40) 75% 50% / 0.14), transparent 70%),
      linear-gradient(180deg, hsl(var(--h) 40% 14% / 0.55), transparent);
    transition: background 0.4s;
  }
  .top {
    display: flex;
    align-items: flex-end;
    gap: 28px;
  }
  .info {
    flex: 1;
    min-width: 0;
    padding-bottom: 4px;
  }
  .eyebrow {
    color: rgb(255 255 255 / 0.72);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  h1 {
    margin: 8px 0 14px;
    font-size: clamp(34px, 5.4vw, 76px);
    font-weight: 800;
    letter-spacing: -0.045em;
    line-height: 1;
    overflow-wrap: anywhere;
  }
  h1.long {
    font-size: clamp(30px, 3.6vw, 52px);
  }
  /* A playlist's title: click to rename it in place. */
  .title-btn {
    padding: 0;
    border-radius: 8px;
    font: inherit;
    letter-spacing: inherit;
    line-height: inherit;
    text-align: left;
    cursor: text;
  }
  .title-btn:hover {
    text-decoration: underline;
    text-decoration-color: rgb(255 255 255 / 0.25);
    text-decoration-thickness: 3px;
    text-underline-offset: 8px;
  }
  h1 :global(.title-edit) {
    width: 100%;
    padding: 2px 10px;
    border-radius: 12px;
  }
  .desc {
    max-width: 720px;
    margin: -4px 0 12px;
    color: var(--text-2);
    font-size: 13.5px;
    line-height: 1.5;
  }
  .spacer {
    flex: 1;
  }
  /* (Sized from nothing, so it shares the row with the source filters, growing into the room
     there is; it only moves to a line of its own when even its smallest doesn't fit.) */
  .synced {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .synced :global(svg) {
    color: #1ed760;
  }
  .synced.warn :global(svg) {
    color: var(--warn);
  }
  .share-btn.shared {
    color: var(--accent-2);
  }
  .tools {
    display: flex;
    flex: 1 1 0;
    justify-content: flex-end;
    align-items: center;
    gap: 10px;
    min-width: min(400px, 100%);
    margin-left: auto;
  }
  .caret {
    margin-left: -2px;
    opacity: 0.6;
  }
  .caret :global(svg) {
    font-size: 14px;
  }
  .skel-cover {
    flex: none;
    width: 200px;
    height: 200px;
    border-radius: 20px;
  }
  .skel-title {
    width: min(420px, 70%);
    height: 64px;
    margin: 10px 0 14px;
    border-radius: 12px;
  }
  .skel-meta {
    width: 220px;
    height: 14px;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    color: var(--text-2);
    font-weight: 500;
  }
  .dot {
    opacity: 0.5;
  }
  /* An artist's or album's page: the way back to all tracks, who the album is by, the rest of an
     album of that name, Spotify. */
  .up {
    color: inherit;
  }
  .up:hover {
    color: var(--text);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .crumb {
    margin: 0 6px;
    opacity: 0.6;
  }
  .by {
    min-width: 0;
  }
  .by :global(.name-link) {
    color: var(--text);
  }
  .more {
    color: inherit;
    text-underline-offset: 3px;
  }
  .more:hover {
    color: var(--text);
    text-decoration: underline;
  }
  .ext {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .ext :global(svg) {
    width: 14px;
    height: 14px;
    color: #1db954;
  }
  .album-art {
    display: grid;
    flex: none;
  }
  .album-art :global(.art) {
    width: 200px;
    height: 200px;
    border-radius: 20px;
    box-shadow: 0 30px 70px -20px rgb(0 0 0 / 0.7);
  }
  @media (max-width: 760px) {
    .album-art :global(.art) {
      width: 132px;
      height: 132px;
      border-radius: 16px;
    }
  }
  .warn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--warn);
  }

  .quiet {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 12px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.45;
  }
  .quiet > :global(svg) {
    flex: none;
    color: var(--c);
    font-size: 15px;
  }
  .quiet.running > :global(svg) {
    animation: quiet-pulse 1.4s ease-in-out infinite;
  }
  .quiet.error {
    color: var(--warn);
  }
  .link-btn {
    margin-left: 6px;
    padding: 0;
    color: var(--accent-2);
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .link-btn:hover {
    color: var(--text);
  }
  @keyframes quiet-pulse {
    50% {
      opacity: 0.35;
    }
  }
  .actionbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px 16px;
    margin-top: 28px;
  }
  .play {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background: var(--accent);
    color: #0d0a22;
    font-size: 22px;
    box-shadow: 0 14px 34px -12px var(--accent);
    transition:
      transform 0.15s,
      background 0.15s;
  }
  .play:hover {
    transform: scale(1.06);
    background: var(--accent-2);
  }

  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  /* On (the usual): tinted with the source's color. Off: faded, struck through, dashed. */
  .stat {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 32px;
    padding: 0 13px 0 11px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--c) 35%, var(--border-2));
    background: color-mix(in srgb, var(--c) 9%, transparent);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 500;
    transition:
      background 0.15s,
      border-color 0.15s,
      color 0.15s;
  }
  .stat :global(svg) {
    color: var(--c);
    font-size: 14px;
  }
  .stat b {
    color: var(--text);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .stat:hover {
    background: color-mix(in srgb, var(--c) 16%, transparent);
  }
  .stat.off {
    border-style: dashed;
    border-color: var(--border-2);
    background: transparent;
    color: var(--text-3);
  }
  .stat.off:hover {
    background: rgb(255 255 255 / 0.05);
    color: var(--text-2);
  }
  .stat.off span {
    text-decoration: line-through;
  }
  .stat.off b {
    color: var(--text-3);
  }
  .stat.off :global(svg) {
    opacity: 0.45;
  }

  /* Phones (and narrow windows): the cover large, on its own and centred, the name and details
     under it, then one row (add, search, ⋯, play), then the source filters. */
  @media (max-width: 760px) {
    .hero {
      padding: calc(var(--topbar-h) + 12px) 16px 16px;
    }
    .top {
      flex-direction: column;
      align-items: center;
      gap: 16px;
      text-align: center;
    }
    .top > :global(.cover.lg),
    .top > :global(.mosaic.lg),
    .top > :global(.artist.lg),
    .album-art :global(.art),
    .skel-cover {
      width: min(55vw, 320px);
      height: min(55vw, 320px);
      border-radius: 16px;
    }
    .top > :global(.artist.lg) {
      border-radius: 50%; /* (an artist's picture is round) */
    }
    .top > :global(.cover.lg svg) {
      font-size: min(18vw, 96px);
    }
    .info {
      width: 100%;
      padding-bottom: 0;
    }
    .title-btn {
      text-align: center;
    }
    .desc {
      margin-inline: auto;
    }
    .meta {
      justify-content: center;
    }
    .skel-title {
      height: 38px;
      margin: 8px auto 10px;
    }
    .skel-meta {
      margin: 0 auto;
    }
    .actionbar {
      flex-wrap: wrap;
      gap: 12px 10px;
      margin-top: 18px;
    }
    .tools {
      display: contents;
    }
    .spacer {
      display: none;
    }
    .add {
      order: 1;
      width: 38px;
      padding: 0;
    }
    .add span,
    .add .caret {
      display: none;
    }
    .actionbar :global(.search) {
      order: 2;
      flex: 1 1 0;
      min-width: 0;
    }
    .options,
    .share-btn {
      order: 3;
    }
    .play {
      order: 4;
      width: 50px;
      height: 50px;
      font-size: 19px;
    }
    .stats {
      order: 5;
      flex-basis: 100%;
    }
  }
  /* Phones: the source filters in one row that scrolls sideways. */
  @media (max-width: 520px) {
    .share-btn {
      display: none; /* (Share… is in the ⋯ menu) */
    }
    .hero {
      padding: calc(var(--topbar-h) + 2px) 16px 12px;
    }
    .eyebrow {
      font-size: 10.5px;
    }
    h1,
    h1.long {
      display: -webkit-box;
      margin: 4px 0 6px;
      overflow: hidden;
      font-size: 28px;
      letter-spacing: -0.03em;
      line-height: 1.1;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }
    .meta {
      font-size: 12.5px;
    }
    .actionbar {
      margin-top: 14px;
    }
    .play {
      width: 48px;
      height: 48px;
    }
    /* (Edge to edge, and fading out on the right: there's more to scroll to.) */
    .stats {
      flex: 0 0 calc(100% + 32px);
      flex-wrap: nowrap;
      margin: 0 -16px;
      padding: 0 16px 2px;
      overflow-x: auto;
      scrollbar-width: none;
      mask-image: linear-gradient(90deg, #000 calc(100% - 28px), transparent);
    }
    .stats::-webkit-scrollbar {
      display: none;
    }
    .stat {
      flex: none;
    }
  }
</style>
