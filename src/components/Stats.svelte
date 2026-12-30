<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import TrackArt from './TrackArt.svelte';
  import PlaylistCover from './PlaylistCover.svelte';
  import Cover from './Cover.svelte';
  import ArtistArt from './ArtistArt.svelte';
  import Card from './charts/Card.svelte';
  import Scope from './charts/Scope.svelte';
  import Columns from './charts/Columns.svelte';
  import Heatmap from './charts/Heatmap.svelte';
  import Segmented from './charts/Segmented.svelte';
  import Ranked from './charts/Ranked.svelte';
  import { store } from '../lib/store.svelte.js';
  import { player, isPlayable } from '../lib/player.svelte.js';
  import { plays } from '../lib/listening.svelte.js';
  import { api } from '../lib/api.js';
  import { openSpotifyHistory } from '../lib/actions.js';
  import { copies } from '../lib/copies.svelte.js';
  import { bandcampBlocked, soundcloudBlocked, sourceMeta, spotifyBlocked, youtubeBlocked } from '../lib/sources.js';
  import { fmtAgo, fmtCount, fmtSpan, playlistHref } from '../lib/util.js';
  import ArtistLinks from './ArtistLinks.svelte';
  import { albumHref, artistHref } from '../lib/names.js';

  /**
   * Stats: what you've listened to in Playlister over a period (from the play log, see
   * listening.svelte.js), your library (worked out here from what the page has), and what's stored
   * where (from the server).
   */
  const PERIODS = [
    { key: 'week', label: 'Past week', before: 'the week before' },
    { key: 'month', label: 'Past month', before: 'the month before' },
    { key: 'year', label: 'Past year', before: 'the year before' },
    { key: 'all', label: 'All time' },
  ];
  const PERIOD_KEY = 'playlister:stats-period';
  // Chart colors, checked for color-blind separation on this surface (in this order).
  // (SoundCloud sits between Bandcamp and YouTube: its orange is too close to Spotify's green, for
  // some color-blind eyes, and to local's amber.)
  const SOURCE_ORDER = ['spotify', 'bandcamp', 'soundcloud', 'youtube', 'local'];
  const SOURCE_COLORS = { spotify: '#17a84a', bandcamp: '#2a9fba', soundcloud: '#ec7428', youtube: '#bf302a', local: '#cc902a' };
  const STORAGE_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'];

  let period = $state(savedPeriod());
  let data = $state.raw(null);
  let loading = $state(false);
  let failed = $state('');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  function savedPeriod() {
    try {
      const p = localStorage.getItem(PERIOD_KEY);
      return PERIODS.some((x) => x.key === p) ? p : 'month';
    } catch {
      return 'month';
    }
  }
  function pick(p) {
    period = p;
    try {
      localStorage.setItem(PERIOD_KEY, p);
    } catch {}
  }

  // (Again when the period changes, or a play is saved.)
  $effect(() => {
    const p = period;
    void plays.saved;
    untrack(() => load(p));
  });
  let seq = 0;
  async function load(p) {
    const mine = ++seq;
    loading = true;
    try {
      const d = await api(`/stats?period=${p}&tz=${encodeURIComponent(tz)}`, { background: true });
      if (mine === seq) {
        data = d;
        failed = '';
      }
    } catch (err) {
      if (mine === seq) failed = err.message;
    } finally {
      if (mine === seq) loading = false;
    }
  }

  // ── Formatting ──────────────────────────────────────────────────────────
  const dur = fmtSpan;
  function bytes(b) {
    b = Number(b) || 0;
    if (b >= 1e12) return `${(b / 1e12).toFixed(1)} TB`;
    if (b >= 1e9) return `${(b / 1e9).toFixed(1)} GB`;
    if (b >= 1e6) return `${(b / 1e6).toFixed(b >= 1e8 ? 0 : 1)} MB`;
    if (b >= 1e3) return `${Math.round(b / 1e3)} KB`;
    return `${b} B`;
  }
  const count = (n, word, many = `${word}s`) => `${fmtCount(n)} ${n === 1 ? word : many}`;
  const ago = fmtAgo;
  const localDate = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  };
  /** "↑ 12% vs the week before", "↑ 14× the year before" (or nothing to compare with). */
  function change(now, before, what) {
    if (before == null || !what) return null;
    if (before === 0) return now > 0 ? { up: true, text: `none ${what}` } : null;
    if (now >= before * 10) return { up: true, text: `${fmtCount(Math.round(now / before))}× ${what}` }; // (not "10579%")
    const p = Math.round(((now - before) / before) * 100);
    if (p === 0) return { up: null, text: `same as ${what}` };
    return { up: p > 0, text: `${Math.abs(p)}% vs ${what}` };
  }

  // ── Listening ───────────────────────────────────────────────────────────
  const L = $derived(data?.listening ?? null);
  const S = $derived(data?.storage ?? null);
  const fromSpotify = $derived(data?.imported?.plays ?? 0); // plays added from Spotify's history
  /** What each tile and card counts (Scope.svelte): plays (with the Spotify history, once it's added), Playlister alone, or this computer. */
  const SCOPE = $derived({
    plays: fromSpotify
      ? { kind: 'spotify', icon: 'spotify', label: 'Playlister + Spotify', title: 'What you played in Playlister, and on Spotify (from the Spotify history you added)' }
      : { kind: 'here', icon: 'wave', label: 'Playlister only', title: 'What you played in Playlister. Add your Spotify history (at the top) to count what you played on Spotify too' },
    lists: {
      kind: 'here',
      icon: 'wave',
      label: 'Playlister only',
      title: fromSpotify ? 'Plays started from your playlists in Playlister: Spotify’s history doesn’t say which playlist a track played from' : 'Plays started from your playlists in Playlister',
    },
    library: { kind: 'here', icon: 'wave', label: 'Playlister only', title: 'Your library in Playlister' },
    disk: { kind: 'disk', icon: 'drive', label: 'This computer', title: 'What’s on this computer' },
  });
  const fromSpotifyYears = $derived.by(() => {
    const [a, b] = [data?.imported?.first, data?.imported?.last].map((x) => (x ? new Date(x).getFullYear() : null));
    return a === b ? String(a ?? '') : `${a}–${b}`;
  });
  const periodInfo = $derived(PERIODS.find((p) => p.key === period));
  const nothingEver = $derived(L && !L.first);
  const nothingNow = $derived(L && L.first && L.totals.plays === 0);

  /** Listening time over the period, in minutes or hours (whichever reads better). */
  const timeline = $derived.by(() => {
    if (!L) return { points: [], format: String };
    const { unit, points } = L.timeline;
    const hours = Math.max(0, ...points.map((p) => p.seconds)) >= 3 * 3600;
    const div = hours ? 3600 : 60;
    const format = (v) => `${fmtCount(Math.round(v * 10) / 10)} ${hours ? 'hr' : 'min'}`;
    const out = points.map((p) => {
      let label = p.key;
      let short = p.key;
      if (unit === 'day') {
        const d = localDate(p.key);
        label = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
        short = period === 'week' ? d.toLocaleDateString([], { weekday: 'short' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
      } else if (unit === 'month') {
        const d = localDate(p.key);
        label = d.toLocaleDateString([], { month: 'long', year: 'numeric' });
        short = d.toLocaleDateString([], d.getMonth() === 0 ? { month: 'short', year: '2-digit' } : { month: 'short' });
      }
      return { key: p.key, label, short, value: p.seconds / div, note: p.plays ? count(p.plays, 'play') : 'nothing played' };
    });
    return { points: out, format };
  });

  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday: 'short' })); // (Jan 1, 2024 was a Monday)
  const heat = $derived(L ? L.hours.map((values, i) => ({ label: weekdays[i], values })) : []);

  const sourceParts = $derived(
    L
      ? SOURCE_ORDER.map((s) => ({ key: s, label: sourceMeta(s).label, value: L.bySource[s] ?? 0, color: SOURCE_COLORS[s], amount: dur(L.bySource[s] ?? 0) }))
      : [],
  );

  // Artists and albums open their pages in your library (names.js).
  const goTo = (href) => (location.hash = href);
  function playTop(t) {
    const list = (L?.tracks ?? []).map((x) => x.id && store.byId.get(x.id)).filter((x) => x && isPlayable(x));
    player.play(t, list.includes(t) ? list : [t], { label: 'Your top tracks', playlistId: null });
  }

  const topTracks = $derived(
    (L?.tracks ?? []).map((t, i) => {
      const live = t.id ? store.byId.get(t.id) : null;
      const playable = live && isPlayable(live);
      return {
        key: t.id ?? `t${i}`,
        name: t.title || 'Untitled',
        by: t.artist,
        sub: dur(t.seconds),
        value: t.plays,
        figure: count(t.plays, 'play'),
        track: live ?? t,
        run: playable ? () => playTop(live) : undefined,
        title: playable ? `Play ${t.title}` : live ? 'Nothing to play it from right now' : 'No longer in your library',
      };
    }),
  );
  const topArtists = $derived(
    (L?.artists ?? []).map((a, i) => ({
      key: `${i}:${a.name}`, // (two can show the same name: an artist renamed since)
      name: a.name,
      sample: a.track,
      sub: dur(a.seconds),
      value: a.plays,
      figure: count(a.plays, 'play'),
      run: () => goTo(artistHref(a.name)),
      title: `Your tracks by ${a.name}`,
    })),
  );
  const topAlbums = $derived(
    (L?.albums ?? []).map((a, i) => ({
      key: `${a.name}\n${a.artist}\n${i}`,
      name: a.name,
      by: a.artist,
      sub: dur(a.seconds),
      value: a.plays,
      figure: count(a.plays, 'play'),
      track: (a.trackId && store.byId.get(a.trackId)) || { album: a.name, title: a.name },
      run: () => goTo(albumHref(a.name, store.artists.first(a.artist))),
      title: `Your tracks from ${a.name}`,
    })),
  );
  const topLists = $derived(
    (L?.playlists ?? []).map((p, i) => ({
      key: p.id ?? `p${i}`,
      id: p.id,
      name: p.name,
      sub: dur(p.seconds),
      value: p.plays,
      figure: count(p.plays, 'play'),
      run: p.id ? () => (location.hash = playlistHref(p.id)) : undefined,
      title: p.id ? `Open ${p.name}` : 'This playlist was deleted',
    })),
  );

  // ── Library (from what the page has) ────────────────────────────────────
  const lib = $derived.by(() => {
    const tracks = store.tracks;
    const n = { length: 0, spotify: 0, spotifyNo: 0, youtube: 0, youtubeNo: 0, bandcamp: 0, bandcampNo: 0, soundcloud: 0, soundcloudNo: 0, local: 0, localMissing: 0, copied: 0, none: 0 };
    const artists = new Map();
    const albums = new Set();
    const added = new Map();
    for (const t of tracks) {
      n.length += Number(t.duration) || 0;
      if (t.spotify) {
        n.spotify++;
        if (spotifyBlocked(t)) n.spotifyNo++;
      }
      if (t.youtube) {
        n.youtube++;
        if (youtubeBlocked(t)) n.youtubeNo++;
      }
      if (t.bandcamp) {
        n.bandcamp++;
        if (bandcampBlocked(t)) n.bandcampNo++;
      }
      if (t.soundcloud) {
        n.soundcloud++;
        if (soundcloudBlocked(t)) n.soundcloudNo++;
      }
      if (t.local) {
        n.local++;
        if (t.local_status !== 'ok') n.localMissing++;
        if (t.local_copy) n.copied++;
      }
      if (!isPlayable(t)) n.none++;
      if (t.artist) artists.set(t.artist, (artists.get(t.artist) ?? 0) + 1);
      if (t.album) albums.add(`${t.album.toLowerCase()}\n${String(t.artist).toLowerCase()}`);
      const month = String(t.added_at ?? '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(month)) added.set(month, (added.get(month) ?? 0) + 1);
    }
    return { tracks: tracks.length, ...n, artists, albums: albums.size, added };
  });

  /** Tracks added: by month, or by year when that spans more than three years. */
  const addedChart = $derived.by(() => {
    const months = [...lib.added.keys()].sort();
    if (!months.length) return [];
    const [fy, fm] = months[0].split('-').map(Number);
    const [ly, lm] = months.at(-1).split('-').map(Number);
    const span = ly * 12 + lm - (fy * 12 + fm);
    const out = [];
    if (span > 36) {
      for (let y = fy; y <= ly; y++) {
        let v = 0;
        for (let m = 1; m <= 12; m++) v += lib.added.get(`${y}-${String(m).padStart(2, '0')}`) ?? 0;
        out.push({ key: String(y), label: String(y), value: v, note: count(v, 'track') });
      }
    } else {
      for (let k = fy * 12 + fm - 1; k <= ly * 12 + lm - 1; k++) {
        const key = `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`;
        const d = localDate(key);
        const v = lib.added.get(key) ?? 0;
        out.push({ key, label: d.toLocaleDateString([], { month: 'long', year: 'numeric' }), short: d.toLocaleDateString([], d.getMonth() === 0 ? { month: 'short', year: '2-digit' } : { month: 'short' }), value: v, note: count(v, 'track') });
      }
    }
    return out;
  });

  const libArtists = $derived(
    [...lib.artists]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10)
      .map(([name, n]) => ({ key: name, name, value: n, figure: count(n, 'track'), run: () => goTo(artistHref(name)), title: `Your tracks by ${name}` })),
  );
  const bigLists = $derived(
    [...store.lists]
      .sort((a, b) => b.ids.length - a.ids.length)
      .slice(0, 10)
      .map((l) => ({
        key: l.id,
        id: l.id,
        name: l.name,
        sub: dur(l.ids.reduce((s, id) => s + (Number(store.byId.get(id)?.duration) || 0), 0)),
        value: l.ids.length,
        figure: count(l.ids.length, 'track'),
        run: () => (location.hash = playlistHref(l.id)),
        title: `Open ${l.name}`,
      })),
  );
  const pct = (n) => (lib.tracks ? `${Math.round((n / lib.tracks) * 100)}%` : '0%');
  const coverage = $derived([
    { key: 'spotify', label: 'Spotify', n: lib.spotify, note: lib.spotifyNo ? `${fmtCount(lib.spotifyNo)} won’t play here` : '' },
    { key: 'youtube', label: 'YouTube', n: lib.youtube, note: lib.youtubeNo ? `${fmtCount(lib.youtubeNo)} won’t play on other sites` : '' },
    { key: 'bandcamp', label: 'Bandcamp', n: lib.bandcamp, note: lib.bandcampNo ? `${fmtCount(lib.bandcampNo)} no longer play` : '' },
    { key: 'soundcloud', label: 'SoundCloud', n: lib.soundcloud, note: lib.soundcloudNo ? `${fmtCount(lib.soundcloudNo)} won’t play here` : '' },
    {
      key: 'local',
      label: 'Local file',
      n: lib.local,
      note: [lib.localMissing && `${fmtCount(lib.localMissing)} not found`, lib.copied && `${fmtCount(lib.copied)} copied to this computer`].filter(Boolean).join(' · '),
    },
    { key: 'none', label: 'Nothing to play', n: lib.none, note: '' },
  ]);

  // ── Storage ─────────────────────────────────────────────────────────────
  const storageParts = $derived(
    S
      ? [
          { key: 'copies', label: 'Local copies', value: S.copies.bytes },
          { key: 'backups', label: 'Backups', value: S.backups.bytes },
          { key: 'covers', label: 'Local covers and artist pictures', value: S.covers.bytes },
          { key: 'cache', label: 'Scans and search results', value: S.cache.bytes },
          { key: 'library', label: 'Library and play history', value: S.library + S.plays },
        ].map((p, i) => ({ ...p, color: STORAGE_COLORS[i], amount: bytes(p.value) }))
      : [],
  );
  const dataTotal = $derived(storageParts.reduce((n, p) => n + p.value, 0));
</script>

<div class={['stats', { loading }]}>
  <header class="head">
    <div class="eyebrow">Library</div>
    <h1>Stats</h1>
    <p class="lead">
      {#if L?.first && fromSpotify}
        Your listening since {new Date(L.first).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })}, here and (from your Spotify history) on Spotify: a track
        counts once you’ve heard 30 seconds of it.
      {:else if L?.first}
        Counting what you play here since {new Date(L.first).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })}: a track counts once you’ve heard 30 seconds of it.
      {:else}
        What you listen to here, your library, and what’s stored where.
      {/if}
    </p>
    {#if data}
      <div class="head-actions">
        <button class="btn ghost sm" onclick={openSpotifyHistory}>
          <Icon name="spotify" />{fromSpotify ? 'Your Spotify history' : 'Add your Spotify history'}
        </button>
        <span>
          {#if fromSpotify}
            {count(fromSpotify, 'play')} from Spotify, {fromSpotifyYears}
          {:else}
            Optional: see what you’ve played on Spotify, back to when you joined
          {/if}
        </span>
      </div>
    {/if}
  </header>

  {#if failed && !data}
    <p class="error"><Icon name="alert" /> Couldn’t load your stats: {failed} <button class="btn ghost sm" onclick={() => load(period)}>Try again</button></p>
  {/if}

  <!-- Listening -->
  <section class="block">
    <div class="block-head">
      <h2>Listening</h2>
      <div class="periods" role="radiogroup" aria-label="Period">
        {#each PERIODS as p (p.key)}
          <button role="radio" aria-checked={period === p.key} class={{ on: period === p.key }} onclick={() => pick(p.key)}>{p.label}</button>
        {/each}
      </div>
    </div>

    {#if nothingEver}
      <div class="empty-card">
        <Icon name="chart" />
        <div>
          <b>Nothing played yet</b>
          <p>
            Playlister starts counting now. A track counts as played once you’ve heard 30 seconds of it (or half of a shorter one), from any source: your most played tracks,
            artists, albums and playlists, and when and where you listen, show up here.
          </p>
          <p>
            Listened on Spotify before? <button class="link" onclick={openSpotifyHistory}>Add your Spotify history</button> to see that here too.
          </p>
        </div>
      </div>
    {:else if L}
      <div class="tiles">
        {@render tile('Listening time', dur(L.totals.seconds), change(L.totals.seconds, L.previous?.seconds, periodInfo?.before), true, '', SCOPE.plays)}
        {@render tile('Plays', fmtCount(L.totals.plays), change(L.totals.plays, L.previous?.plays, periodInfo?.before), false, '', SCOPE.plays)}
        {@render tile('Different tracks', fmtCount(L.totals.tracks), change(L.totals.tracks, L.previous?.tracks, periodInfo?.before), false, '', SCOPE.plays)}
        {@render tile('Artists', fmtCount(L.totals.artists), change(L.totals.artists, L.previous?.artists, periodInfo?.before), false, '', SCOPE.plays)}
        {@render tile('Days in a row', fmtCount(L.streak), null, false, L.streak ? 'with something played, up to today' : 'play something today to start one', SCOPE.plays)}
      </div>

      {#if nothingNow}
        <p class="quiet">Nothing played in the {periodInfo.label.toLowerCase()}. Pick a longer period to see more.</p>
      {:else}
        <div class="grid">
          <Card title="Listening time" sub={periodInfo.key === 'all' ? 'Since your first play' : periodInfo.label} tableable wide scope={SCOPE.plays}>
            {#snippet children(table)}
              <Columns points={timeline.points} format={timeline.format} name="Listening time" {table} />
            {/snippet}
          </Card>

          <Card title="Top tracks" sub="By plays" scope={SCOPE.plays}>
            {#snippet children()}
              <Ranked rows={topTracks} art={trackArt} />
            {/snippet}
          </Card>
          <Card title="Top artists" sub="By plays" scope={SCOPE.plays}>
            {#snippet children()}
              <Ranked rows={topArtists} art={nameArt} />
            {/snippet}
          </Card>
          <Card title="Top albums" sub="By plays" scope={SCOPE.plays}>
            {#snippet children()}
              <Ranked rows={topAlbums} art={trackArt} empty="No albums yet" />
            {/snippet}
          </Card>
          <Card title="Top playlists" sub="By plays started from them" scope={SCOPE.lists}>
            {#snippet children()}
              <Ranked rows={topLists} art={listArt} empty="Nothing played from a playlist yet" />
            {/snippet}
          </Card>

          <Card title="Where you listened" sub="Listening time by source" tableable scope={SCOPE.plays}>
            {#snippet children(table)}
              <Segmented parts={sourceParts} name="Listening time" {table} />
            {/snippet}
          </Card>
          <Card title="When you listen" sub="Listening time by weekday and hour" tableable scope={SCOPE.plays}>
            {#snippet children(table)}
              <Heatmap rows={heat} format={dur} {table} />
            {/snippet}
          </Card>
        </div>
      {/if}

      {#if L.recent.length}
        <div class="grid">
          <Card title="Recently played" wide scope={SCOPE.plays}>
            {#snippet children()}
              <ul class="recent">
                {#each L.recent as r, i (i)}
                  <li>
                    <TrackArt track={(r.id && store.byId.get(r.id)) || r} size={36} />
                    <span class="what">
                      <b>{r.title || 'Untitled'}</b>
                      <small
                        ><ArtistLinks field={r.artist} fallback="" />{#if r.playlist}{r.artist ? ' · ' : ''}from {#if r.playlistId}<a
                              class="from"
                              href={playlistHref(r.playlistId)}>{r.playlist}</a
                            >{:else}{r.playlist}{/if}{/if}</small
                      >
                    </span>
                    {#if r.source}
                      <span class="via" style:color={sourceMeta(r.source).color} title="Played from {sourceMeta(r.source).label}"><Icon name={sourceMeta(r.source).icon} /></span>
                    {/if}
                    <span class="when" title={new Date(r.at).toLocaleString()}>{ago(r.at)}</span>
                  </li>
                {/each}
              </ul>
            {/snippet}
          </Card>
        </div>
      {/if}
    {/if}
  </section>

  <!-- Library -->
  <section class="block">
    <div class="block-head"><h2>Your library</h2></div>
    {#if store.loaded}
    <div class="tiles">
      {@render tile('Tracks', fmtCount(lib.tracks), null, false, `${dur(lib.length)} of music`, null)}
      {@render tile('Playlists', fmtCount(store.lists.length), null, false, store.folders.length ? `in ${count(store.folders.length, 'folder')}` : '', null)}
      {@render tile('Artists', fmtCount(lib.artists.size), null, false, '', null)}
      {@render tile('Albums', fmtCount(lib.albums), null, false, '', null)}
      {@render tile('Nothing to play', fmtCount(lib.none), null, false, lib.none ? 'tracks without a source that plays here' : 'every track can play', null)}
    </div>
    <div class="grid">
      <Card title="Where your tracks can play from" sub="Tracks with each source (one track can have several)" scope={SCOPE.library}>
        {#snippet children()}
          <ul class="meters">
            {#each coverage as c (c.key)}
              <li>
                <span class="m-name">
                  {#if c.key !== 'none'}<span class="m-ico" style:color={sourceMeta(c.key).color}><Icon name={sourceMeta(c.key).icon} /></span>{/if}
                  {c.label}
                  {#if c.note}<small>{c.note}</small>{/if}
                </span>
                <span class="m-bar" aria-hidden="true"><i style:width={pct(c.n)} style:background={SOURCE_COLORS[c.key] ?? 'var(--text-3)'}></i></span>
                <span class="m-fig">{fmtCount(c.n)} <small>{pct(c.n)}</small></span>
              </li>
            {/each}
          </ul>
        {/snippet}
      </Card>
      <Card title="Tracks added" sub={addedChart.length && !addedChart[0].short ? 'By year' : 'By month'} tableable scope={SCOPE.library}>
        {#snippet children(table)}
          <Columns points={addedChart} format={(v) => fmtCount(v)} name="Tracks added" height={150} {table} />
        {/snippet}
      </Card>
      <Card title="Most tracks by" sub="Artists with the most tracks in your library" scope={SCOPE.library}>
        {#snippet children()}
          <Ranked rows={libArtists} art={nameArt} />
        {/snippet}
      </Card>
      <Card title="Biggest playlists" sub="By tracks" scope={SCOPE.library}>
        {#snippet children()}
          <Ranked rows={bigLists} art={listArt} empty="No playlists yet" />
        {/snippet}
      </Card>
    </div>
    {:else}
      <p class="quiet">Looking…</p>
    {/if}
  </section>

  <!-- Storage -->
  <section class="block">
    <div class="block-head"><h2>Files and storage</h2></div>
    {#if S}
      <div class="tiles">
        {@render tile('Tracks with a local file', fmtCount(lib.local), null, false, lib.localMissing ? `${fmtCount(lib.localMissing)} not found right now` : lib.local ? 'all found' : '', SCOPE.library)}
        {@render tile(
          'Files in your music folder',
          S.music.files == null ? '—' : fmtCount(S.music.files),
          null,
          false,
          !S.music.found ? 'the folder isn’t there right now' : S.music.scannedAt ? `last looked ${ago(S.music.scannedAt)}` : 'not looked through yet',
          SCOPE.disk,
        )}
        {@render tile(
          'Copied to this computer',
          bytes(S.copies.bytes),
          null,
          false,
          S.copies.files
            ? count(S.copies.files, 'file')
            : !S.music.remote
              ? 'not needed: the music folder is on this computer'
              : copies.view?.status === 'off'
                ? 'copying is off (Settings → Local music folder)'
                : 'nothing yet',
          SCOPE.disk,
        )}
        {@render tile('Free space', S.free == null ? '—' : bytes(S.free), null, false, S.disk ? `of ${bytes(S.disk)} where Playlister keeps its data` : '', SCOPE.disk)}
      </div>
      <div class="grid">
        <Card title="Playlister’s data folder" sub="{bytes(dataTotal)} in {S.dataPath}" tableable wide scope={SCOPE.disk}>
          {#snippet children(table)}
            <Segmented parts={storageParts} name="Size" {table} />
            <p class="small-note">Your music folder: {S.music.path}. Backups are saved before anything big (Start over, restoring) and from Settings.</p>
          {/snippet}
        </Card>
      </div>
    {:else if !failed}
      <p class="quiet">Looking…</p>
    {/if}
  </section>
</div>

{#snippet tile(label, value, delta = null, hero = false, note = '', scope = null)}
  <div class={['tile', { hero }]}>
    <span class="t-label">{label}</span>
    <b class="t-value">{value}</b>
    {#if delta}
      <span class="t-note">
        {#if delta.up !== null}<Icon name={delta.up ? 'up' : 'down'} />{/if}{delta.text}
      </span>
    {:else if note}
      <span class="t-note">{note}</span>
    {/if}
    {#if scope}<span class="t-scope"><Scope {scope} /></span>{/if}
  </div>
{/snippet}

{#snippet trackArt(r)}
  <TrackArt track={r.track} size={32} />
{/snippet}
{#snippet nameArt(r)}
  <ArtistArt name={r.name} title={r.sample ?? ''} />
{/snippet}
{#snippet listArt(r)}
  {#if r.id}<PlaylistCover id={r.id} name={r.name} size="xs" />{:else}<Cover name={r.name} size="xs" />{/if}
{/snippet}

<style>
  .stats {
    display: grid;
    gap: 28px;
    padding: 0 32px 48px;
    transition: opacity 0.2s;
  }
  /* (While a new period loads, the old numbers stay, dimmed.) */
  .stats.loading .block:first-of-type :global(.card),
  .stats.loading .block:first-of-type .tiles {
    opacity: 0.6;
  }
  .head {
    margin-top: calc(-1 * var(--topbar-h));
    margin-inline: -32px;
    padding: calc(var(--topbar-h) + 28px) 32px 4px;
    background:
      radial-gradient(70% 120% at 0% 0%, hsl(258 75% 45% / 0.36), transparent 62%),
      radial-gradient(50% 90% at 80% 0%, hsl(298 75% 50% / 0.14), transparent 70%),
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
    max-width: 70ch;
    margin: 0;
    color: var(--text-2);
    font-size: 14px;
  }
  .head-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-top: 14px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .head-actions .btn {
    color: var(--text);
  }
  .head-actions .btn :global(svg) {
    color: #1ed760;
  }
  .link {
    padding: 0;
    color: var(--accent-2);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .link:hover {
    color: var(--text);
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--warn);
    font-size: 13px;
  }
  .block {
    display: grid;
    gap: 14px;
  }
  .block-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 750;
    letter-spacing: -0.02em;
  }
  .periods {
    display: flex;
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--panel);
  }
  .periods button {
    padding: 5px 11px;
    border-radius: 7px;
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 500;
  }
  .periods button:hover {
    color: var(--text);
  }
  .periods button.on {
    background: var(--active);
    box-shadow: inset 0 0 0 1px var(--border-2);
    color: var(--text);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 10px;
    transition: opacity 0.2s;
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
    overflow-wrap: anywhere;
  }
  .hero .t-value {
    font-size: 48px;
    letter-spacing: -0.035em;
  }
  /* (The arrow by the first line when the note wraps, not between the lines.) */
  .t-note {
    display: flex;
    align-items: flex-start;
    gap: 3px;
    color: var(--text-3);
    font-size: 12px;
    line-height: 1.4;
  }
  .t-note :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  /* (At the bottom, so the labels line up along a row of tiles.) */
  .t-scope {
    display: flex;
    margin-top: auto;
    padding-top: 8px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr));
    gap: 12px;
  }
  .quiet {
    margin: 0;
    color: var(--text-3);
    font-size: 13px;
  }
  .empty-card {
    display: flex;
    gap: 14px;
    padding: 18px;
    border: 1px dashed var(--border-2);
    border-radius: 14px;
    color: var(--text-2);
    font-size: 13.5px;
  }
  .empty-card > :global(svg) {
    flex: none;
    color: var(--accent-2);
    font-size: 22px;
  }
  .empty-card b {
    color: var(--text);
  }
  .empty-card p {
    max-width: 75ch;
    margin: 4px 0 0;
  }
  .recent {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
    gap: 4px 16px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .recent li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 4px 0;
  }
  .what {
    display: grid;
    flex: 1;
    min-width: 0;
  }
  .what b,
  .what small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .what b {
    font-size: 13px;
    font-weight: 500;
  }
  .what small {
    color: var(--text-3);
    font-size: 11.5px;
  }
  .from {
    color: inherit;
    text-underline-offset: 2px;
  }
  .from:hover {
    color: var(--text);
    text-decoration: underline;
  }
  .via {
    display: grid;
    font-size: 14px;
  }
  .when {
    flex: none;
    color: var(--text-3);
    font-size: 12px;
  }
  .meters {
    display: grid;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .meters li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(80px, 34%) 74px;
    align-items: center;
    gap: 12px;
  }
  .m-name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 7px;
    min-width: 0;
    font-size: 13px;
  }
  .m-name small {
    flex-basis: 100%;
    padding-left: 22px;
    color: var(--text-3);
    font-size: 11.5px;
  }
  .m-ico {
    display: grid;
    font-size: 15px;
  }
  .m-bar {
    height: 8px;
    border-radius: 999px;
    background: var(--panel-2);
  }
  .m-bar i {
    display: block;
    height: 100%;
    min-width: 3px;
    border-radius: 999px;
  }
  .m-fig {
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .m-fig small {
    color: var(--text-3);
    font-size: 11.5px;
  }
  .small-note {
    margin: 0;
    color: var(--text-3);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  @media (max-width: 520px) {
    /* (A finger's reach: the periods across the width, each 36 px tall.) */
    .periods {
      width: 100%;
    }
    .periods button {
      flex: 1;
      min-height: 36px;
    }
    /* (Two across: a last tile left alone in its row takes the whole row.) */
    .tiles > :global(.tile:last-child:nth-child(odd of .tile:not(.hero))) {
      grid-column: 1 / -1;
    }
  }
  @media (max-width: 760px) {
    .stats {
      padding: 0 16px 40px;
    }
    .head {
      margin-inline: -16px;
      padding: calc(var(--topbar-h) + 12px) 16px 4px;
    }
    .tile.hero {
      grid-column: 1 / -1;
    }
    .hero .t-value {
      font-size: 40px;
    }
    .meters li {
      grid-template-columns: minmax(0, 1fr) 70px;
    }
    .m-bar {
      grid-column: 1 / -1;
      grid-row: 2;
    }
  }
</style>
