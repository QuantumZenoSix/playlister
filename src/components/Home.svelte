<script>
  import { untrack } from 'svelte';
  import SyncNotices from './SyncNotices.svelte';
  import Icon from './Icon.svelte';
  import PlaylistCover from './PlaylistCover.svelte';
  import ArtistArt from './ArtistArt.svelte';
  import ArtistLinks from './ArtistLinks.svelte';
  import { artistHref } from '../lib/names.js';
  import Scope from './charts/Scope.svelte';
  import TrackArt from './TrackArt.svelte';
  import { store } from '../lib/store.svelte.js';
  import { player, isPlayable, playableSources } from '../lib/player.svelte.js';
  import { plays } from '../lib/listening.svelte.js';
  import { ui } from '../lib/ui.svelte.js';
  import { api } from '../lib/api.js';
  import { toast } from '../lib/toast.svelte.js';
  import {
    chooseLocalFile,
    findOnBandcamp,
    findOnSoundCloud,
    findOnSpotify,
    findOnYouTube,
    findSpotifyVersion,
    openInbox,
    setUpSpotify,
  } from '../lib/actions.js';
  import { fmtAgo, fmtCount, fmtSpan, playlistHref } from '../lib/util.js';
  import { problemText, sourceHref, sourceMeta } from '../lib/sources.js';
  import { linkCheck } from '../lib/linkcheck.svelte.js';
  import { undoable } from '../lib/undo.js';

  /**
   * Home: this week's listening, the inbox (your Spotify playlist named "Playlister": tracks to
   * put into playlists), and the playlists you played from lately.
   */
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let data = $state.raw(null);
  let failed = $state('');
  let checking = $state(false);

  // (Again when a play is saved, and when the inbox window closes. Opening Home also checks your
  // Spotify playlist "Playlister" for new tracks.)
  let opening = true;
  $effect(() => {
    void plays.saved;
    if (ui.inbox) return;
    const check = opening;
    opening = false;
    untrack(() => load({ check }));
  });

  let seq = 0;
  let pollTimer;
  async function load({ check = false } = {}) {
    const mine = ++seq;
    clearTimeout(pollTimer);
    try {
      const d = await api(`/home?tz=${encodeURIComponent(tz)}${check ? '&check=1' : ''}`, { background: true });
      if (mine !== seq) return;
      data = d;
      failed = '';
      if (d.inbox.checking) pollTimer = setTimeout(() => load(), 2500); // (the inbox is being read: show it when it's done)
    } catch (err) {
      if (mine === seq) failed = err.message;
    }
  }
  $effect(() => () => clearTimeout(pollTimer));

  async function checkNow() {
    checking = true;
    try {
      const inbox = await api('/inbox/check', { method: 'POST', background: true });
      data = { ...data, inbox };
      if (inbox.error) toast(inbox.error, 'error');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      checking = false;
    }
  }

  const hour = new Date().getHours();
  const greeting = hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const today = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  const W = $derived(data?.week ?? null);
  const I = $derived(data?.inbox ?? null);
  const waiting = $derived(I?.counts.pending ?? 0);
  const scope = $derived(
    data?.fromSpotify
      ? { kind: 'spotify', icon: 'spotify', label: 'Playlister + Spotify', title: 'What you played in Playlister, and on Spotify (from the Spotify history you added)' }
      : { kind: 'here', icon: 'wave', label: 'Playlister only', title: 'What you played in Playlister' },
  );
  function change(now, before) {
    if (before == null) return '';
    if (before === 0) return now > 0 ? 'none the week before' : '';
    const p = Math.round(((now - before) / before) * 100);
    return p === 0 ? 'same as the week before' : `${p > 0 ? '↑' : '↓'} ${Math.abs(p)}% vs the week before`;
  }

  // Played lately: the playlists played from most recently; before any, your first playlists.
  const recent = $derived.by(() => {
    const out = (data?.recentLists ?? []).map((r) => ({ list: store.listById.get(r.id), at: r.at })).filter((x) => x.list);
    return out.length ? out : store.lists.slice(0, 8).map((list) => ({ list, at: null }));
  });
  const playedAny = $derived((data?.recentLists ?? []).some((r) => store.listById.has(r.id)));

  function playList(list) {
    const tracks = list.ids.map((id) => store.byId.get(id)).filter(Boolean);
    const at = tracks.findIndex(isPlayable);
    if (at < 0) return toast(`Nothing in “${list.name}” can play right now`, 'error');
    player.play(tracks[at], tracks, { index: at, label: list.name, playlistId: list.id });
  }
  const playingFrom = (id) => player.context.playlistId === id && player.currentId;

  // ── Broken links (see server/health.js) ──────────────────────────────────
  // Links that stopped working, what replaced them, and what else plays the track. Read again when
  // a playlist's links have been checked.
  const L = $derived(data?.links ?? null);
  const broken = $derived(
    (L?.entries ?? [])
      .map((e) => {
        const t = store.byId.get(e.trackId);
        // (What plays the track now, and, for one with no replacement, how to find one yourself.)
        return t && { e, t, meta: sourceMeta(e.source), plays: playableSources(t), fix: e.how ? null : fixer(e.source, t) };
      })
      .filter(Boolean),
  );
  const fixedBroken = $derived(broken.filter((x) => x.e.how));
  const FEW = 5;
  let allBroken = $state(false);
  const shownBroken = $derived(allBroken ? broken : broken.slice(0, FEW));
  let checkSeen = null;
  $effect(() => {
    const p = linkCheck.progress;
    if (!p || p.status === 'running' || p.id === checkSeen) return;
    checkSeen = p.id;
    untrack(() => load());
  });
  const when = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const day = (iso) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
  /** A link as a few readable words: its address without the https://www., or a file's name and folder. */
  function shortLink(source, value) {
    if (!value) return '';
    if (source === 'local') return value.split('/').slice(-2).join('/');
    const href = sourceHref(source, value);
    try {
      const u = new URL(href);
      return `${u.host.replace(/^www\./, '')}${u.pathname}${u.search}`.replace(/\/$/, '');
    } catch {
      return value;
    }
  }
  function howText(e) {
    const label = sourceMeta(e.source).label;
    if (e.how === 'copy') return 'from another copy of the song in your library';
    if (e.how === 'search') return `found on ${label}`;
    if (e.how === 'folder') return 'found elsewhere in your music folder';
    if (e.how === 'back') return 'it plays again';
    return e.replacement ? 'you linked another' : 'you removed it';
  }
  /** What you can do about one with no replacement: find one yourself. */
  function fixer(source, t) {
    if (source === 'youtube') return { label: 'Find a video…', run: () => findOnYouTube(t) };
    if (source === 'bandcamp') return { label: 'Find one…', run: () => findOnBandcamp(t) };
    if (source === 'soundcloud') return { label: 'Link another…', run: () => findOnSoundCloud(t) };
    if (source === 'local') return { label: 'Choose the file…', run: () => chooseLocalFile(t) };
    return store.info.spotifyApi?.configured
      ? { label: 'Find a version…', run: () => findSpotifyVersion(t) }
      : { label: 'Find one…', run: () => findOnSpotify(t) };
  }
  function playBroken(t) {
    if (!isPlayable(t)) return toast(`Nothing plays “${t.title}” right now`, 'error');
    player.play(t, [t], { label: 'Home', playlistId: null, href: '#/' });
  }
  async function clearBroken(ids, what) {
    try {
      await api('/links/clear', { method: 'POST', body: { ids } });
      load();
      undoable(what, async () => {
        await api('/links/clear', { method: 'POST', body: { ids, restore: true } });
        load();
      });
    } catch (err) {
      toast(err.message, 'error');
    }
  }
  async function lookAgain(e, t) {
    try {
      await api('/links/again', { method: 'POST', body: { id: e.id } });
      toast(`Looking at the ${sourceMeta(e.source).label} link of “${t.title}” again…`);
      store.followChanges(1500);
      setTimeout(() => load(), 6000);
    } catch (err) {
      toast(err.message, 'error');
    }
  }
</script>

<div class="home">
  <header class="head">
    <div class="eyebrow">{today}</div>
    <h1>{greeting}</h1>
    <p class="lead">
      {#if store.loaded}{fmtCount(store.tracks.length)} tracks in {fmtCount(store.lists.length)} playlists.{/if}
      <a href="#/stats">See all your stats</a>
    </p>
  </header>

  {#if failed && !data}
    <p class="error"><Icon name="alert" /> Couldn’t load Home: {failed} <button class="btn ghost sm" onclick={load}>Try again</button></p>
  {/if}

  {#if I && waiting}{@render inboxBlock()}{/if}

  <SyncNotices />

  {#if !W && !failed}
    <section class="block" aria-busy="true" aria-label="Loading this week">
      <div class="block-head"><h2>This week</h2></div>
      <div class="tiles">
        {#each [true, false, false, false] as hero, i (i)}<div class={['tile', 'skel-tile', { hero }]}><span class="skel"></span><span class="skel"></span></div>{/each}
      </div>
    </section>
  {:else if W}
    <section class="block">
      <div class="block-head">
        <h2>This week</h2>
        <a class="more" href="#/stats">More stats <Icon name="chevron" /></a>
      </div>
      <div class="tiles">
        <div class="tile hero">
          <span class="t-label">Listening time</span>
          {#if W.totals.plays}
            <b class="t-value">{fmtSpan(W.totals.seconds)}</b>
            <span class="t-note">{change(W.totals.seconds, W.previous?.seconds) || 'today and the 6 days before'}</span>
          {:else}
            <b class="t-value quiet">Nothing yet</b>
            <span class="t-note">Play something: a track counts once you’ve heard 30 seconds of it</span>
          {/if}
          <span class="t-scope"><Scope {scope} /></span>
        </div>
        <div class="tile">
          <span class="t-label">Plays</span>
          <b class="t-value">{fmtCount(W.totals.plays)}</b>
          <span class="t-note">{fmtCount(W.totals.tracks)} different {W.totals.tracks === 1 ? 'track' : 'tracks'}</span>
          <span class="t-scope"><Scope {scope} /></span>
        </div>
        <div class="tile">
          <span class="t-label">Most played artist</span>
          {#if W.artist}
            <a class="who" href={artistHref(W.artist.name)} title="Your tracks by {W.artist.name}">
              <ArtistArt name={W.artist.name} title={W.artist.track} />
              <b class="t-name">{W.artist.name}</b>
            </a>
            <span class="t-note">{fmtCount(W.artist.plays)} {W.artist.plays === 1 ? 'play' : 'plays'} · {fmtSpan(W.artist.seconds)}</span>
          {:else}
            <b class="t-value">—</b>
            <span class="t-note">nothing played this week yet</span>
          {/if}
          <span class="t-scope"><Scope {scope} /></span>
        </div>
        <div class="tile">
          <span class="t-label">Days in a row</span>
          <b class="t-value">{fmtCount(W.streak)}</b>
          <span class="t-note">{W.streak ? 'with something played, up to today' : 'play something today to start one'}</span>
          <span class="t-scope"><Scope {scope} /></span>
        </div>
      </div>
    </section>
  {/if}

  {#if store.lists.length}
    <section class="block">
      <div class="block-head">
        <h2>{playedAny ? 'Played lately' : 'Your playlists'}</h2>
        {#if !playedAny}<span class="hint">Play something from a playlist and it shows here</span>{/if}
      </div>
      <div class="lists">
        {#each recent as r (r.list.id)}
          <div class={['list', { playing: playingFrom(r.list.id) }]}>
            <div class="art">
              <a class="art-link" href={playlistHref(r.list.id)} title="Open {r.list.name}" tabindex="-1">
                <PlaylistCover id={r.list.id} name={r.list.name} size="lg" />
              </a>
              <button class="play" title="Play {r.list.name}" aria-label="Play {r.list.name}" onclick={() => playList(r.list)}>
                <Icon name="play" />
              </button>
            </div>
            <a class="name" href={playlistHref(r.list.id)}>{r.list.name}</a>
            <span class="sub">
              {fmtCount(r.list.ids.length)} {r.list.ids.length === 1 ? 'track' : 'tracks'}{r.at ? ` · ${fmtAgo(r.at)}` : ''}
            </span>
          </div>
        {/each}
      </div>
    </section>
  {/if}

  {#if broken.length}{@render brokenBlock()}{/if}

  {#if I && !waiting}{@render inboxBlock()}{/if}
</div>

{#snippet brokenBlock()}
  <section class="block" aria-labelledby="broken-h">
    <div class="block-head">
      <h2 id="broken-h">Broken links</h2>
      <span class="hint">
        {fmtCount(L.checked)} {L.checked === 1 ? 'link' : 'links'} checked in the last 30 days
        {#if fixedBroken.length}<button
            class="link"
            onclick={() =>
              clearBroken(
                fixedBroken.map((x) => x.e.id),
                `Took ${fmtCount(fixedBroken.length)} fixed ${fixedBroken.length === 1 ? 'link' : 'links'} off the list`,
              )}>Clear the fixed ones</button
          >{/if}
      </span>
    </div>
    <ul class="broken">
      {#each shownBroken as { e, t, meta, plays, fix } (e.id)}
        <li class={['bl', { open: !e.how }]}>
          <button class="bl-art" title="Play “{t.title}”" aria-label="Play {t.title}" onclick={() => playBroken(t)}><TrackArt track={t} size={44} /></button>
          <div class="bl-main">
            <div class="bl-head">
              <button class="bl-title" title="Play" onclick={() => playBroken(t)}>{t.title}</button>
              <span class="bl-by"><ArtistLinks field={t.artist} /></span>
            </div>
            <div class="bl-what" style:--c={meta.color}>
              <Icon name={meta.icon} />
              <span><b>{meta.label}</b>: {problemText(e.source, e.problem)} · <time datetime={e.foundAt} title="Found {new Date(e.foundAt).toLocaleString()}">{when(e.foundAt)}</time></span>
            </div>
            <div class="bl-links">
              {#if e.source === 'local'}
                <span class="old" title={e.link}>{shortLink(e.source, e.link)}</span>
              {:else}
                <a class="old" href={sourceHref(e.source, e.link)} target="_blank" rel="noopener noreferrer" title="The link that stopped working: {e.link}">{shortLink(e.source, e.link)}</a>
              {/if}
              {#if e.how && e.replacement && e.how !== 'back'}
                <span class="arrow" aria-label="replaced by">→</span>
                {#if e.source === 'local'}
                  <span class="new" title={e.replacement}>{shortLink(e.source, e.replacement)}</span>
                {:else}
                  <a class="new" href={sourceHref(e.source, e.replacement)} target="_blank" rel="noopener noreferrer" title={e.replacement}>{shortLink(e.source, e.replacement)}</a>
                {/if}
              {/if}
            </div>
            <div class="bl-status">
              {#if e.how}
                <span class="ok"><Icon name="check" /> {howText(e)} · <time datetime={e.replacedAt}>{when(e.replacedAt)}</time></span>
              {:else}
                <span class="wait">No replacement found yet · checked {fmtAgo(e.checkedAt)}, again around <time datetime={e.nextAt}>{day(e.nextAt)}</time></span>
                <span class="acts">
                  <button class="link" onclick={fix.run}>{fix.label}</button>
                  <button class="link" title="Check the link again, and look for a replacement, now" onclick={() => lookAgain(e, t)}>Look again</button>
                </span>
              {/if}
            </div>
            <div class="bl-also">
              {#if plays.length}
                <span>Plays from</span>
                {#each plays as s (s)}<span class="ico" style:--c={sourceMeta(s).color} title={sourceMeta(s).label}><Icon name={sourceMeta(s).icon} /></span>{/each}
              {:else}
                <span class="none"><Icon name="alert" /> Nothing else plays it right now</span>
              {/if}
            </div>
          </div>
          <button class="bl-x" title="Take it off this list" aria-label="Take {t.title} off this list" onclick={() => clearBroken([e.id], `Took “${t.title}” off the list`)}><Icon name="x" /></button>
        </li>
      {/each}
    </ul>
    {#if broken.length > FEW}
      <div class="row"><button class="btn ghost sm" onclick={() => (allBroken = !allBroken)}>{allBroken ? 'Show fewer' : `Show all ${fmtCount(broken.length)}`}</button></div>
    {/if}
  </section>
{/snippet}

{#snippet problem()}
  {#if I.error}
    <p class="err"><Icon name="alert" />{I.error}</p>
    {#if I.reconnect}<div class="row"><button class="btn ghost sm" onclick={() => setUpSpotify('account')}>Connect again…</button></div>{/if}
  {/if}
{/snippet}

{#snippet inboxBlock()}
  <section class="block">
    <div class="block-head">
      <h2>From Spotify</h2>
      {#if I.found || I.connected}
        <span class="hint">
          {#if I.checking || checking}
            Checking…
          {:else if I.checkedAt}
            Checked {fmtAgo(I.checkedAt)}
          {/if}
          <button class="link" disabled={I.checking || checking} onclick={checkNow}>Check now</button>
        </span>
      {/if}
    </div>
    <div class={['inbox', { todo: waiting }]}>
      <span class="logo"><Icon name="spotify" /></span>
      <div class="text">
        {#if !I.keySet || !I.connected}
          <b>Send tracks here from Spotify</b>
          <p>
            Make a public playlist named <i>Playlister</i> on Spotify and add tracks to it from anywhere, your phone too. They show up here, and
            Playlister suggests which of your playlists each one fits. It needs your Spotify account connected.
          </p>
          <div class="row"><button class="btn primary sm" onclick={() => setUpSpotify('account')}>Connect Spotify…</button></div>
        {:else if !I.found}
          <b>No playlist named “Playlister” on your Spotify yet</b>
          <p>
            {#if I.followedOnly}
              There’s one you follow, but it isn’t yours. Make your own playlist named <i>Playlister</i> (public) on Spotify, and add tracks to it.
            {:else}
              Make a public playlist named <i>Playlister</i> on Spotify and add tracks to it from anywhere. They show up here to put into your
              playlists.
            {/if}
          </p>
          {@render problem()}
        {:else if waiting}
          <b>{fmtCount(waiting)} {waiting === 1 ? 'track' : 'tracks'} to put into playlists</b>
          <p>Added to <a href={I.playlistUrl} target="_blank" rel="noopener noreferrer">{I.name || 'Playlister'}</a> on Spotify, and not in any of your playlists yet.</p>
          <ul class="waiting">
            {#each I.waiting as t (t.id)}
              <li>
                {#if t.art}<img src={t.art} alt="" loading="lazy" referrerpolicy="no-referrer" />{:else}<span class="ph"><Icon name="note" /></span>{/if}
                <span><b>{t.title}</b><small><ArtistLinks field={t.artist} fallback="" /></small></span>
              </li>
            {/each}
            {#if waiting > I.waiting.length}<li class="more-n">and {fmtCount(waiting - I.waiting.length)} more</li>{/if}
          </ul>
          <div class="row"><button class="btn primary sm" onclick={openInbox}>Put them into playlists…</button></div>
          {@render problem()}
        {:else}
          <b>All caught up</b>
          <p>
            Every track in <a href={I.playlistUrl} target="_blank" rel="noopener noreferrer">{I.name || 'Playlister'}</a> on Spotify is in your
            playlists{I.counts.added ? `: ${fmtCount(I.counts.added)} put there from here` : ''}{I.counts.already
              ? `${I.counts.added ? ',' : ':'} ${fmtCount(I.counts.already)} already there`
              : ''}{I.counts.dismissed ? `, and ${fmtCount(I.counts.dismissed)} you left out` : ''}. Add more to it on Spotify any time.
          </p>
          {#if I.counts.dismissed}<div class="row"><button class="btn ghost sm" onclick={openInbox}>See what you left out…</button></div>{/if}
          {@render problem()}
        {/if}
      </div>
    </div>
  </section>
{/snippet}

<style>
  .home {
    display: grid;
    gap: 28px;
    padding: 0 32px 48px;
  }
  .head {
    margin-top: calc(-1 * var(--topbar-h));
    margin-inline: -32px;
    padding: calc(var(--topbar-h) + 28px) 32px 4px;
    background:
      radial-gradient(70% 120% at 0% 0%, hsl(258 75% 45% / 0.36), transparent 62%),
      radial-gradient(50% 90% at 80% 0%, hsl(200 75% 50% / 0.12), transparent 70%),
      linear-gradient(180deg, hsl(258 40% 14% / 0.55), transparent);
  }
  .eyebrow {
    color: rgb(255 255 255 / 0.72);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  h1 {
    margin: 8px 0 12px;
    font-size: clamp(34px, 5.4vw, 76px);
    font-weight: 800;
    letter-spacing: -0.045em;
    line-height: 1;
  }
  .lead {
    margin: 0;
    color: var(--text-2);
    font-size: 14px;
  }
  .lead a,
  .text a {
    color: var(--accent-2);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--danger);
  }
  .block {
    display: grid;
    gap: 14px;
  }
  .block-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px 16px;
  }
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .hint {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .more {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 600;
  }
  .more:hover {
    color: var(--text);
  }
  .link {
    padding: 0;
    color: var(--accent-2);
    font: inherit;
    font-weight: 600;
  }
  .link:hover:not(:disabled) {
    color: var(--text);
  }
  .link:disabled {
    opacity: 0.5;
  }

  /* This week */
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 10px;
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    padding: 14px 16px;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--panel);
  }
  .tile.hero {
    grid-column: span 2;
  }
  .t-label {
    color: var(--text-2);
    font-size: 12.5px;
  }
  .t-value {
    font-size: 26px;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.15;
  }
  .hero .t-value {
    font-size: 48px;
    letter-spacing: -0.035em;
  }
  .t-note {
    color: var(--text-3);
    font-size: 12px;
  }
  .t-value.quiet {
    color: var(--text-2);
    font-size: 30px;
  }
  .skel-tile {
    min-height: 128px;
    gap: 12px;
  }
  .skel-tile .skel:first-child {
    width: 40%;
    height: 12px;
  }
  .skel-tile .skel:last-child {
    width: 70%;
    height: 30px;
  }
  .t-scope {
    display: flex;
    margin-top: auto;
    padding-top: 8px;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    margin: 2px 0;
    color: inherit;
  }
  .who:hover .t-name {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .t-name {
    overflow: hidden;
    font-size: 17px;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Played lately */
  .lists {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 18px 16px;
  }
  .list {
    position: relative;
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .art {
    position: relative;
    margin-bottom: 8px;
  }
  .art-link {
    display: block;
    border-radius: 14px;
    overflow: hidden;
    box-shadow: 0 10px 30px -14px rgb(0 0 0 / 0.8);
  }
  .art-link :global(.mosaic),
  .art-link :global(.cover) {
    width: 100%;
    height: auto;
    aspect-ratio: 1;
    border-radius: 14px;
  }
  .play {
    position: absolute;
    right: 10px;
    bottom: 10px;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 8px 20px -6px rgb(0 0 0 / 0.7);
    color: #fff;
    font-size: 18px;
    opacity: 0;
    transform: translateY(6px);
    transition:
      opacity 0.15s,
      transform 0.15s;
  }
  .list:hover .play,
  .play:focus-visible,
  .list.playing .play {
    opacity: 1;
    transform: none;
  }
  .name {
    overflow: hidden;
    color: var(--text);
    font-size: 14px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name:hover {
    text-decoration: underline;
  }
  .list.playing .name {
    color: var(--accent-2);
  }
  .sub {
    color: var(--text-3);
    font-size: 12px;
  }

  /* From Spotify */
  .inbox {
    display: flex;
    gap: 14px;
    padding: 16px 18px;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--panel);
    color: var(--text-2);
    font-size: 13.5px;
    line-height: 1.55;
  }
  .inbox.todo {
    border-color: rgb(30 215 96 / 0.3);
    background: linear-gradient(135deg, rgb(30 215 96 / 0.07), transparent 60%), var(--panel);
  }
  .logo {
    flex: none;
    color: #1ed760;
    font-size: 26px;
  }
  .text {
    display: grid;
    gap: 6px;
    min-width: 0;
  }
  .text > b {
    color: var(--text);
    font-size: 15px;
  }
  .text p {
    max-width: 75ch;
    margin: 0;
  }
  .row {
    display: flex;
    gap: 8px;
    margin-top: 4px;
  }
  .err {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--warn);
    font-size: 12.5px;
  }
  .waiting {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 6px 14px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
  .waiting li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .waiting img,
  .ph {
    flex: none;
    width: 36px;
    height: 36px;
    border-radius: 6px;
    object-fit: cover;
  }
  .ph {
    display: grid;
    place-items: center;
    background: var(--panel-2);
    color: var(--text-3);
  }
  .waiting li > span {
    display: grid;
    min-width: 0;
  }
  .waiting b,
  .waiting small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .waiting b {
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
  }
  .waiting small {
    color: var(--text-3);
    font-size: 12px;
  }
  .more-n {
    color: var(--text-3);
    font-size: 12.5px;
  }

  /* Broken links */
  .broken {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .bl {
    position: relative;
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) auto;
    align-items: start;
    gap: 12px;
    padding: 12px 10px 12px 14px;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--panel);
    font-size: 12.5px;
  }
  .bl.open {
    border-color: rgb(245 181 68 / 0.3);
  }
  .bl-art {
    padding: 0;
    border-radius: 6px;
    overflow: hidden;
  }
  .bl-main {
    display: grid;
    gap: 3px;
    min-width: 0;
  }
  .bl-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }
  .bl-title {
    flex: none;
    max-width: 70%;
    overflow: hidden;
    padding: 0;
    color: var(--text);
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bl-title:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .bl-by {
    overflow: hidden;
    color: var(--text-3);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bl-what {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    color: var(--text-2);
  }
  .bl-what > :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--c);
    font-size: 14px;
  }
  .bl-what b {
    color: var(--text);
    font-weight: 600;
  }
  .bl-links {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    min-width: 0;
  }
  .old,
  .new {
    max-width: 100%;
    overflow: hidden;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .old {
    color: var(--text-3);
    text-decoration: line-through;
    text-decoration-color: rgb(255 255 255 / 0.3);
  }
  .new {
    color: var(--accent-2);
  }
  a.old:hover,
  a.new:hover {
    color: var(--text);
  }
  .arrow {
    color: var(--text-3);
  }
  .bl-status {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 12px;
    color: var(--text-3);
  }
  .bl-status .ok {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--text-2);
  }
  .bl-status .ok > :global(svg) {
    color: #16a34a;
  }
  .bl-status .wait {
    color: var(--warn);
  }
  .acts {
    display: inline-flex;
    gap: 14px;
  }
  .bl-also {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    color: var(--text-3);
  }
  .bl-also .ico {
    display: inline-flex;
    color: var(--c);
    font-size: 13px;
  }
  .bl-also .none {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--warn);
  }
  .bl-x {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    color: var(--text-3);
    font-size: 14px;
  }
  .bl-x:hover {
    background: rgb(255 255 255 / 0.07);
    color: var(--text);
  }

  @media (max-width: 760px) {
    .home {
      padding: 0 16px 40px;
    }
    .head {
      margin-inline: -16px;
      padding: calc(var(--topbar-h) + 12px) 16px 4px;
    }
    .tile.hero {
      grid-column: 1 / -1;
    }
    .lists {
      grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
    }
    .play {
      opacity: 1;
      transform: none;
    }
  }
  /* Phones: playlists as compact tiles, two across (a tap opens one), like Spotify's home. */
  @media (max-width: 520px) {
    /* (Two across: a last tile left alone in its row takes the whole row.) */
    .tiles > :global(.tile:last-child:nth-child(odd of .tile:not(.hero))) {
      grid-column: 1 / -1;
    }
    .lists {
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .list {
      grid-template-columns: 56px minmax(0, 1fr);
      align-items: center;
      column-gap: 10px;
      height: 56px;
      padding-right: 8px;
      overflow: hidden;
      border-radius: 8px;
      background: rgb(255 255 255 / 0.07);
    }
    .list.playing {
      background: rgb(139 123 255 / 0.16);
    }
    .art {
      display: contents;
    }
    .art-link {
      grid-column: 1;
      border-radius: 0;
      box-shadow: none;
    }
    .art-link :global(.mosaic),
    .art-link :global(.cover) {
      width: 56px;
      height: 56px;
      border-radius: 0;
      font-size: 18px;
    }
    .name {
      display: -webkit-box;
      grid-column: 2;
      font-size: 12.5px;
      line-height: 1.25;
      white-space: normal;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }
    /* (The whole tile opens it.) */
    .name::after {
      content: '';
      position: absolute;
      inset: 0;
    }
    .sub,
    .play {
      display: none;
    }
    .bl {
      grid-template-columns: 40px minmax(0, 1fr) auto;
      gap: 10px;
      padding: 10px 4px 10px 10px;
    }
    .bl-head {
      flex-direction: column;
      align-items: start;
      gap: 0;
    }
    .bl-title {
      max-width: 100%;
    }
    .bl-x,
    .acts .link {
      min-height: 40px;
    }
    .acts {
      gap: 20px;
    }
    .bl-x {
      width: 40px;
    }
  }
</style>
