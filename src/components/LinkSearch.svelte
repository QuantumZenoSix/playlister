<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { api } from '../lib/api.js';
  import { sourceHref, sourceMeta } from '../lib/sources.js';
  import { fmtTime } from '../lib/util.js';

  /**
   * In-page search on YouTube or Bandcamp (ui.linkSearch.source): results with a preview, the best
   * match for the track preselected. Resolves with the chosen result ({ url, title, … }) or null.
   */
  const COPY = {
    youtube: { noun: 'video', nouns: 'videos', placeholder: 'Artist and song title…' },
    bandcamp: { noun: 'track', nouns: 'tracks', placeholder: 'Artist and track title…' },
    spotify: { noun: 'track', nouns: 'tracks', placeholder: 'Artist and track title…' },
  };

  let dialog = $state();
  let input = $state();
  let query = $state('');
  let results = $state.raw([]);
  let best = $state(null);
  let picked = $state(null); // the result shown in the preview
  let autoplay = $state(false);
  let loading = $state(false);
  let error = $state('');
  let searched = $state('');
  let result = null;
  let seq = 0;

  const req = $derived(ui.linkSearch);
  const source = $derived(req?.source ?? 'youtube');
  const meta = $derived(sourceMeta(source));
  const copy = $derived(COPY[source] ?? COPY.youtube);
  let stream = $state(''); // Bandcamp preview audio
  let streamError = $state('');

  $effect(() => {
    const r = ui.linkSearch;
    if (!r) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      query = r.query ?? '';
      results = [];
      best = null;
      picked = null;
      autoplay = false;
      error = '';
      searched = '';
      result = null;
      if (!dialog.open) dialog.showModal();
      if (matchMedia('(pointer: fine)').matches) input?.focus(); // (not the close button; not on touch: it searches by itself)
      if (query.trim()) search();
    });
  });

  async function search(e) {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return input?.focus();
    const id = ++seq;
    loading = true;
    error = '';
    try {
      const t = req?.track ?? {};
      const params = new URLSearchParams({ q, title: t.title ?? '', artist: t.artist ?? '', album: t.album ?? '' });
      const data = await api(`/${source}/search?${params}`);
      if (id !== seq) return;
      results = data.results;
      best = data.best;
      searched = q;
      // Show the best guess right away (without playing it).
      show(data.results.find((r) => r.id === data.best) ?? null, false);
    } catch (err) {
      if (id === seq) error = err.message;
    } finally {
      if (id === seq) loading = false;
    }
  }

  function preview(r) {
    show(r, true);
  }

  /** Bandcamp tracks play through their stream (Bandcamp's own player can't autoplay). */
  async function show(r, play) {
    picked = r;
    autoplay = play;
    stream = '';
    streamError = '';
    if (!r || source !== 'bandcamp' || !play) return;
    try {
      const { stream: url } = await api(`/bandcamp/stream?url=${encodeURIComponent(r.url)}`);
      if (picked === r) stream = url;
    } catch (err) {
      if (picked === r) streamError = err.message;
    }
  }

  function use(r = picked) {
    if (!r) return;
    result = r;
    dialog.close();
  }

  function onclose() {
    const r = ui.linkSearch;
    ui.linkSearch = null;
    picked = null; // stops the player
    stream = '';
    r?.resolve(result);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class={['yt', source]}
  aria-label="Find on {meta.label}"
  {onclose}
  onclick={(e) => e.target === dialog && dialog.close()}
  style:--c={meta.color}
>
  {#if req}
    <div class="wrap">
      <header>
        <div>
          <h2><span class="logo"><Icon name={meta.icon} /></span>Find on {meta.label}</h2>
          {#if req.track?.title}
            <p class="sub"><b>{req.track.title}</b>{req.track.artist ? ` · ${req.track.artist}` : ''}</p>
          {/if}
        </div>
        <button class="icon-btn" aria-label="Close" onclick={() => dialog.close()}><Icon name="x" /></button>
      </header>

      <form class="search" onsubmit={search}>
        <label class="box">
          <Icon name="search" />
          <input bind:this={input} bind:value={query} placeholder={copy.placeholder} autocomplete="off" spellcheck="false" />
        </label>
        <button class="btn ghost" type="submit" disabled={loading}>{loading ? 'Searching…' : 'Search'}</button>
      </form>

      <div class="body">
        <div class={['results', { loading }]}>
          {#if error}
            <p class="msg error"><Icon name="alert" />{error}</p>
          {:else if !results.length && searched && !loading}
            <p class="msg">No {copy.nouns} found for “{searched}”.</p>
          {:else if !results.length && loading}
            <p class="msg">Searching {meta.label}…</p>
          {/if}
          {#each results as r (r.id)}
            <button
              class={['result', { on: picked?.id === r.id }]}
              onclick={() => preview(r)}
              ondblclick={() => use(r)}
              title="Click to preview · double-click to use"
            >
              <span class="thumb">
                {#if r.thumb}<img src={r.thumb} alt="" loading="lazy" referrerpolicy="no-referrer" />{/if}
                {#if r.seconds}<span class="len">{fmtTime(r.seconds)}</span>{/if}
                <span class="play"><Icon name="play" /></span>
              </span>
              <span class="meta">
                <span class="title">{r.title}</span>
                {#if source !== 'youtube'}
                  <span class="channel">{[r.artist, r.album].filter(Boolean).join(' · ') || 'Unknown artist'}</span>
                {:else}
                  <span class="channel">{r.channel || 'Unknown channel'}</span>
                {/if}
                <span class="badges">
                  {#if r.id === best}<span class="badge best">Best match</span>{/if}
                  {#if r.usedBy}<span class="badge used" title="Already linked to “{r.usedBy}”">In your library</span>{/if}
                </span>
              </span>
            </button>
          {/each}
        </div>

        <aside class="preview">
          {#if picked && source === 'spotify'}
            {#key picked.id}
              <!-- Spotify's own player (full track if you're logged in to Spotify in this browser). -->
              <iframe
                class="spotify-player"
                src="https://open.spotify.com/embed/track/{picked.id}?utm_source=generator"
                title={picked.title}
                allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                loading="lazy"
              ></iframe>
            {/key}
            <p class="ptitle">{picked.title}</p>
            <p class="pmeta">
              {[picked.artist, picked.album].filter(Boolean).join(' · ')}{picked.seconds ? ` · ${fmtTime(picked.seconds)}` : ''}
              · <a href={picked.url} target="_blank" rel="noopener noreferrer">Open on Spotify <Icon name="external" /></a>
            </p>
          {:else if picked && source === 'bandcamp'}
            <div class="art">
              {#if picked.thumb}<img src={picked.thumb.replace(/_3\.jpg$/, '_10.jpg')} alt="" referrerpolicy="no-referrer" />{/if}
            </div>
            {#if stream}
              <!-- svelte-ignore a11y_media_has_caption -->
              <audio class="audio" src={stream} controls {@attach (el) => void el.play().catch(() => {})}></audio>
            {:else if streamError}
              <p class="pmeta warn">Can’t preview this one here ({streamError}).</p>
            {:else if !autoplay}
              <button class="btn ghost sm listen" onclick={() => show(picked, true)}><Icon name="play" />Listen</button>
            {:else}
              <p class="pmeta">Loading…</p>
            {/if}
            <p class="ptitle">{picked.title}</p>
            <p class="pmeta">
              {[picked.artist, picked.album].filter(Boolean).join(' · ')}
              · <a href={sourceHref('bandcamp', picked.url)} target="_blank" rel="noopener noreferrer">Open on Bandcamp <Icon name="external" /></a>
            </p>
          {:else if picked}
            {#key `${picked.id}:${autoplay}`}
              <div class="player">
                <iframe
                  src="https://www.youtube-nocookie.com/embed/{picked.id}?rel=0&autoplay={autoplay ? 1 : 0}"
                  title={picked.title}
                  allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                  allowfullscreen
                  referrerpolicy="strict-origin-when-cross-origin"
                ></iframe>
              </div>
            {/key}
            <p class="ptitle">{picked.title}</p>
            <p class="pmeta">
              {picked.channel}{picked.seconds ? ` · ${fmtTime(picked.seconds)}` : ''}
              · <a href={picked.url} target="_blank" rel="noopener noreferrer">Open on YouTube <Icon name="external" /></a>
            </p>
          {:else}
            <div class={['empty', { square: source !== 'youtube' }]}><Icon name={meta.icon} /><span>Pick a {copy.noun} to preview it here</span></div>
          {/if}
        </aside>
      </div>

      <footer>
        <span class="hint">Click a {copy.noun} to preview it, double-click to use it.</span>
        <button class="btn ghost" onclick={() => dialog.close()}>Cancel</button>
        <button class="btn primary" disabled={!picked} onclick={() => use()}>Use this {copy.noun}</button>
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .yt {
    width: min(1000px, calc(100vw - 24px));
    height: min(720px, calc(var(--room) - 32px));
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
    padding: 18px 16px 6px 24px;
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
    color: var(--c);
    font-size: 22px;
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
  .search {
    display: flex;
    gap: 8px;
    padding: 8px 24px 12px;
  }
  .box {
    display: flex;
    flex: 1;
    min-width: 0; /* (on a phone: narrower than its text, so the Search button stays on screen) */
    align-items: center;
    gap: 10px;
    height: 40px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid var(--border-2);
    background: var(--input);
    color: var(--text-3);
  }
  .box:focus-within {
    border-color: rgb(139 123 255 / 0.75);
    box-shadow: 0 0 0 4px rgb(139 123 255 / 0.16);
  }
  .box input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--text);
  }

  .body {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) minmax(0, 400px);
    gap: 16px;
    min-height: 0;
    padding: 0 24px;
  }
  .results {
    min-height: 0;
    overflow-y: auto;
    padding-right: 4px;
    transition: opacity 0.15s;
  }
  .results.loading {
    opacity: 0.55;
  }
  .result {
    display: flex;
    gap: 12px;
    width: 100%;
    padding: 6px;
    border-radius: 12px;
    text-align: left;
    transition: background 0.1s;
  }
  .result:hover {
    background: var(--hover);
  }
  .result.on {
    background: rgb(139 123 255 / 0.14);
    box-shadow: inset 0 0 0 1px rgb(139 123 255 / 0.35);
  }
  .thumb {
    position: relative;
    flex: none;
    width: 152px;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: 8px;
    background: var(--panel-2);
  }
  .bandcamp .thumb,
  .spotify .thumb {
    width: 64px;
    aspect-ratio: 1;
  }
  .spotify-player {
    display: block;
    width: 100%;
    height: 152px;
    border: 0;
    border-radius: 12px;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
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
    font-size: 22px;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .result:hover .play {
    opacity: 1;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    padding-top: 2px;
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
    gap: 6px;
  }
  .badge {
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
  }
  .badge.best {
    background: rgb(95 211 141 / 0.14);
    color: #7fe0a6;
  }
  .badge.used {
    background: rgb(245 181 68 / 0.12);
    color: var(--warn);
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
  .art {
    overflow: hidden;
    aspect-ratio: 1;
    max-height: 300px;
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
  .listen {
    margin-top: 10px;
  }
  .pmeta.warn {
    margin-top: 10px;
    color: var(--warn);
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
  }
  .pmeta a {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--accent-2);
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
  .empty.square {
    aspect-ratio: 1;
    max-height: 300px;
  }
  .empty :global(svg) {
    font-size: 28px;
  }
  .msg {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 8px 6px;
    color: var(--text-3);
    font-size: 13px;
  }
  .msg.error {
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(255 93 108 / 0.1);
    color: #ff9aa4;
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
    .body {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(0, 1fr);
      overflow-y: auto;
    }
    .preview {
      order: -1;
    }
    .thumb {
      width: 120px;
    }
    .hint {
      display: none;
    }
    footer {
      justify-content: flex-end; /* (with the hint gone: the buttons on the right, as in every dialog) */
    }
  }
</style>
