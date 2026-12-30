<script>
  import Icon from './Icon.svelte';
  import SourcePill from './SourcePill.svelte';
  import TrackArt from './TrackArt.svelte';
  import { store } from '../lib/store.svelte.js';
  import { player, isPlayable } from '../lib/player.svelte.js';
  import { sourceBlocked, sourceHref, sourceMeta } from '../lib/sources.js';
  import { mouseDevice, touchInput } from '../lib/input.js';
  import { fmtTime, playlistHref } from '../lib/util.js';
  import PlaylistCover from './PlaylistCover.svelte';
  import ArtistLinks from './ArtistLinks.svelte';

  /**
   * Artist and album names open their page in the library (names.js); playlist names, the playlist.
   * A click on one isn't a row click (selection), nor a double-click (play).
   */
  const stop = (e) => e.stopPropagation();
  const linkProps = { draggable: 'false', onclick: stop, ondblclick: stop };
  import { chooseLocalFile } from '../lib/actions.js';

  /**
   * Clicks, right-clicks and drags are handled by TrackList (it knows the selection).
   * mark: 'before' | 'after' | null — where dragged rows would land.
   * reorder: the playlist is being reordered: a ≡ handle (TrackList drags it) instead of ⋯.
   */
  let { track, pos, hits = null, showLists, selected = false, dragging = false, mark = null, reorder = false, onmenu } = $props();

  /** `text` in runs, the letters a search matched (hits: indexes) marked: [{ text, on }]. */
  function runs(text, idx) {
    if (!idx?.length) return [{ text, on: false }];
    const on = new Set(idx);
    const out = [];
    for (let i = 0; i < text.length; i++) {
      const m = on.has(i);
      if (out.at(-1)?.on === m) out.at(-1).text += text[i];
      else out.push({ text: text[i], on: m });
    }
    return out;
  }

  const tags = $derived(showLists ? track.playlists.map((id) => ({ id, name: store.playlistName(id) })) : []);

  const playable = $derived(isPlayable(track));
  const current = $derived(player.currentId === track.id);
  const active = $derived(current && !player.paused);

  /** When there's no local file, the row's hover action opens the first streaming link instead. */
  const link = $derived.by(() => {
    for (const s of store.sources) {
      if (s === 'local') continue;
      const href = sourceHref(s, track[s]);
      if (href) return { href, label: sourceMeta(s).label };
    }
    return null;
  });

  /**
   * On a phone the Sources column gives way to small icons by the artist: the sources this track
   * has (dimmed when one won't play here; a missing local file in red). The one playing is lit.
   */
  const mini = $derived(
    store.sources
      .filter((s) => track[s])
      .map((s) => ({
        s,
        meta: sourceMeta(s),
        state:
          s === 'local'
            ? track.local_status === 'ok'
              ? 'ok'
              : 'bad'
            : sourceBlocked(track, s)
              ? 'off'
              : 'ok',
      })),
  );

  function ondblclick(e) {
    if (touchInput() || reorder) return; // (touch: a single tap plays; reordering: a click picks it. See TrackList)
    if (e.target.closest('a, button')) return;
    if (playable) playHere();
    else chooseLocalFile(track);
  }

  /** Plays this row (in a list with the track twice, from this copy on), or pauses it if it's playing. */
  function playHere() {
    if (track.id === player.currentId) return player.toggle(track);
    const i = store.visible.findIndex((r) => r.pos === pos);
    player.play(track, undefined, { index: i >= 0 ? i : null });
  }
</script>

{#snippet marked(text, idx)}{#each runs(text, idx) as r, i (i)}{#if r.on}<mark>{r.text}</mark>{:else}{r.text}{/if}{/each}{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class={['row', { current, selected, dragging, reorder, 'drop-before': mark === 'before', 'drop-after': mark === 'after' }]}
  data-pos={pos}
  data-id={track.id}
  draggable={mouseDevice && !reorder ? 'true' : 'false'}
  aria-selected={selected}
  {ondblclick}
>
  <div class="c-idx">
    {#if current}
      <span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>
    {:else}
      <span class="num">{pos}</span>
    {/if}
    {#if playable}
      <button class="idx-btn" aria-label={active ? 'Pause' : 'Play'} onclick={playHere}>
        <Icon name={active ? 'pause' : 'play'} />
      </button>
    {:else if link}
      <a class="idx-btn" href={link.href} target="_blank" rel="noopener noreferrer" title="Open on {link.label}">
        <Icon name="external" />
      </a>
    {/if}
  </div>

  <div class="c-title">
    <TrackArt {track} size={40} />
    <div class="names">
      <span class="title" title={track.title || undefined}
        >{#if current}<span class="eq mini-eq" aria-hidden="true"><i></i><i></i><i></i></span>{/if}{#if track.title}{@render marked(
            track.title,
            hits?.title,
          )}{:else}Untitled{/if}</span
      >
      <span class="sub">
        {#if mini.length}
          <span class="mini-src" aria-hidden="true">
            {#each mini as m (m.s)}<span class={['ms', m.state, { live: current && player.source === m.s }]} style:--c={m.meta.color}
                ><Icon name={m.meta.icon} /></span
              >{/each}
          </span>
        {/if}
        <span class="artist"><ArtistLinks field={track.artist} hits={hits?.artist} onclick={stop} ondblclick={stop} /></span>
      </span>
    </div>
  </div>

  <div class="c-album">
    {#if track.album}<a class="link" href={store.albumHrefOf(track)} {...linkProps} title="Your tracks from {track.album}"
        >{@render marked(track.album, hits?.album)}</a
      >{/if}
  </div>

  {#if showLists}
    <div class="c-lists">
      {#each tags as p (p.id)}
        <a class="tag" href={playlistHref(p.id)} title={p.name} draggable="false"><PlaylistCover id={p.id} name={p.name} size="tiny" />{p.name}</a>
      {/each}
    </div>
  {/if}

  <div class="c-len">{Number(track.duration) > 0 ? fmtTime(Number(track.duration)) : ''}</div>

  <div class="c-src">
    {#each store.sources as s (s)}
      <SourcePill source={s} {track} />
    {/each}
  </div>

  <div class="c-act">
    {#if reorder}
      <!-- (TrackList drags it; ↑ ↓ move it one place.) -->
      <button class="icon-btn sm grip" title="Drag to move (↑ ↓ to move by one)" aria-label="Move {track.title || 'this track'}: drag, or ↑ ↓">
        <Icon name="grip" />
      </button>
    {:else}
      <button class="icon-btn sm" title="More" aria-label="More actions" onclick={(e) => onmenu(e.currentTarget, pos)}>
        <Icon name="more" />
      </button>
    {/if}
  </div>
</div>

<style>
  /* Letters a search matched. */
  mark {
    border-radius: 2px;
    background: rgb(139 123 255 / 0.22);
    color: inherit;
  }
  .row {
    height: 60px;
    border-radius: 10px;
    color: var(--text-2);
    transition: background 0.12s;
  }
  .row:hover {
    background: rgb(255 255 255 / 0.045);
  }
  .row.current {
    background: rgb(139 123 255 / 0.07);
  }
  .row.current .title {
    color: var(--accent-2);
  }
  .row {
    user-select: none;
    -webkit-touch-callout: none; /* (a long press opens the track's menu, not the browser's) */
    -webkit-tap-highlight-color: transparent;
  }
  /* Touch: swiped to the right, it goes into the queue (TrackList). It follows the finger,
     showing what letting go does; far enough, that turns solid. */
  .row:global(.swiping) {
    position: relative;
    overflow: hidden;
  }
  .row:global(.swiping) > * {
    transform: translateX(var(--sx, 0px));
  }
  .row:global(.settle) > * {
    transition: transform 0.2s ease;
  }
  .row:global(.swiping)::before {
    content: '+ Add to queue';
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    padding-left: 16px;
    border-radius: inherit;
    background: rgb(139 123 255 / 0.16);
    color: var(--accent-2);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    transition: background 0.12s, color 0.12s;
  }
  .row:global(.swiping.armed)::before {
    background: var(--accent);
    color: #fff;
  }
  /* Touch: the artist and album are part of the row (a tap plays it), not links: the track's sheet
     (press and hold, or ⋯) has them. */
  @media (hover: none) {
    .row .link,
    .row :global(.name-link) {
      pointer-events: none;
    }
  }
  .sub {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .mini-src,
  .eq.mini-eq {
    display: none;
  }
  .row.selected {
    background: rgb(139 123 255 / 0.16);
  }
  .row.selected:hover {
    background: rgb(139 123 255 / 0.22);
  }
  .row.selected .title {
    color: #fff;
  }
  .row.dragging {
    opacity: 0.35;
  }
  .row.drop-before {
    box-shadow: inset 0 2px 0 var(--accent);
    border-radius: 0;
  }
  .row.drop-after {
    box-shadow: inset 0 -2px 0 var(--accent);
    border-radius: 0;
  }

  .c-idx {
    position: relative;
    display: grid;
    place-items: center;
    height: 100%;
    color: var(--text-3);
    font-size: 13.5px;
    font-variant-numeric: tabular-nums;
  }
  .idx-btn {
    position: absolute;
    inset: 0;
    margin: auto;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    color: var(--text);
    font-size: 15px;
    opacity: 0;
    transition: opacity 0.12s, background 0.12s;
  }
  .idx-btn:hover {
    background: var(--hover-strong);
  }
  .row:hover .idx-btn,
  .idx-btn:focus-visible {
    opacity: 1;
  }
  .row:hover .num,
  .row:hover .c-idx .eq {
    opacity: 0;
  }

  .eq {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 14px;
  }
  /* (Scaled, not resized: the bars move without the row being laid out again on every frame.) */
  .eq i {
    width: 3px;
    height: 100%;
    border-radius: 1px;
    background: var(--accent-2);
    transform-origin: bottom;
    animation: eq 0.8s ease-in-out infinite alternate;
  }
  .eq i:nth-child(2) {
    animation-duration: 0.55s;
    animation-delay: -0.2s;
  }
  .eq i:nth-child(3) {
    animation-duration: 0.7s;
    animation-delay: -0.4s;
  }
  :global(.is-paused) .eq i {
    animation-play-state: paused;
  }
  @keyframes eq {
    from {
      transform: scaleY(0.22);
    }
    to {
      transform: scaleY(1);
    }
  }

  .c-title {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .names {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .title,
  .artist,
  .c-album {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    color: var(--text);
    font-size: 14.5px;
    font-weight: 500;
  }
  .artist {
    font-size: 13px;
  }
  .c-album {
    font-size: 13.5px;
  }
  .link {
    color: inherit;
    text-underline-offset: 2px;
  }
  .link:hover {
    color: var(--text);
    text-decoration: underline;
  }
  .c-album .link {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: max-content;
  }

  .c-lists {
    display: flex;
    gap: 6px;
    overflow: hidden;
    mask-image: linear-gradient(90deg, #000 82%, transparent);
  }
  .tag {
    display: flex;
    align-items: center;
    gap: 5px;
    flex: none;
    padding: 2px 8px 2px 2px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: rgb(255 255 255 / 0.04);
    color: var(--text-2);
    font-size: 11.5px;
    font-weight: 500;
    transition:
      background 0.15s,
      color 0.15s;
  }
  .tag:hover {
    background: rgb(255 255 255 / 0.1);
    color: var(--text);
  }

  .c-src {
    display: flex;
    gap: 6px;
  }
  .c-act {
    display: flex;
    justify-content: center;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .row:hover .c-act,
  .row.selected .c-act,
  .row.reorder .c-act,
  .c-act:focus-within {
    opacity: 1;
  }
  /* Reordering: the handle takes the finger (no scrolling from it), and shows it can be grabbed. */
  .grip {
    color: var(--text-2);
    cursor: grab;
    touch-action: none;
  }
  .grip:active {
    cursor: grabbing;
  }
  .row.reorder {
    cursor: pointer;
  }

  @media (hover: none) {
    .c-act {
      opacity: 1;
    }
  }
  .sub .artist {
    min-width: 0;
  }
  /* Touch, picking several: a check over the artwork of each picked track. */
  @media (hover: none) {
    .c-title {
      position: relative;
    }
    .row.selected .c-title::before {
      content: '✓';
      position: absolute;
      left: 0;
      top: 50%;
      z-index: 1;
      display: grid;
      place-items: center;
      width: 40px;
      height: 40px;
      border-radius: 8px;
      background: rgb(139 123 255 / 0.82);
      color: #fff;
      font-size: 20px;
      font-weight: 700;
      transform: translateY(-50%);
    }
  }

  /* Phones: the sources as small icons by the artist (the column is hidden: app.css), and the
     playing track marked by its title. */
  @media (max-width: 520px) {
    .mini-src {
      display: inline-flex;
      flex: none;
      gap: 4px;
    }
    .ms {
      display: grid;
      place-items: center;
      color: var(--c);
      font-size: 12px;
    }
    .ms.off {
      opacity: 0.35;
    }
    .ms.bad {
      color: var(--danger);
    }
    .ms.live {
      filter: drop-shadow(0 0 4px var(--c));
    }
    .eq.mini-eq {
      display: inline-flex;
      height: 11px;
      margin-right: 7px;
      vertical-align: -1px;
    }
    .mini-eq i {
      width: 2px;
    }
    .title {
      font-size: 15px;
    }
  }
</style>
