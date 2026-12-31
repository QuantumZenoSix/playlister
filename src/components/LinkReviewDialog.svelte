<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { jobs } from '../lib/jobs.svelte.js';
  import { api } from '../lib/api.js';
  import { toast } from '../lib/toast.svelte.js';
  import { sourceHref, sourceMeta, spotifyReason, youtubeReason } from '../lib/sources.js';
  import { fmtCount, fmtTime } from '../lib/util.js';
  import { createTicker, isSelectAll, onControl } from '../lib/ticker.js';

  const KINDS = { veryclose: 'Very close', close: 'Artist match', weak: 'Title only' };
  const ORDER = { veryclose: 0, close: 1, weak: 2 };
  const ONLY = { veryclose: 'Only very close', close: 'Only artist matches', weak: 'Only title-only ones' };
  const tickers = { clear: createTicker(), unsure: createTicker() };

  let dialog = $state();
  let clear = $state([]); // [{ ...proposal, on, pick }]
  let unsure = $state([]);
  let tab = $state('clear');
  let preview = $state(null); // a candidate: { id, title, sub, seconds, thumb }
  let stream = $state(''); // Bandcamp: the previewed track's audio
  let streamError = $state('');
  let loading = $state(false);
  let saving = $state(false);
  let error = $state('');
  let job = $state.raw(null);
  let clearDone = $state(0);

  const open = $derived(ui.review);
  const clearChosen = $derived(clear.filter((p) => p.on));
  const unsureChosen = $derived(unsure.filter((p) => p.on));
  const pickOf = (p) => p.candidates.find((c) => c.id === p.pick) ?? p.candidates[0];
  /** Works for every platform: what differs is the logo, the preview player and the wording. */
  const source = $derived(job?.source ?? 'youtube');
  const meta = $derived(sourceMeta(source));
  const embed = (id) =>
    source === 'spotify'
      ? `https://open.spotify.com/embed/track/${id}?utm_source=generator`
      : `https://www.youtube-nocookie.com/embed/${id}?rel=0&autoplay=1`;

  $effect(() => {
    if (!ui.review) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(load);
  });

  // Bandcamp previews play the track's stream (Bandcamp's own player can't start by itself).
  $effect(() => {
    const p = preview;
    stream = '';
    streamError = '';
    if (!p || source !== 'bandcamp') return;
    api(`/bandcamp/stream?url=${encodeURIComponent(p.id)}`, { background: true }).then(
      (r) => preview === p && (stream = r.stream),
      (err) => preview === p && (streamError = err.message),
    );
  });

  async function load() {
    clear = [];
    unsure = [];
    preview = null;
    error = '';
    saving = false;
    clearDone = 0;
    loading = true;
    if (!dialog.open) dialog.showModal();
    try {
      const data = await api('/autolink/review');
      job = data.job;
      const rows = data.proposals.map((p) => ({ ...p, pick: p.candidates[0]?.id, on: p.kind !== 'weak' }));
      clear = together(rows.filter((p) => p.kind === 'clear'));
      unsure = together(rows.filter((p) => p.kind !== 'clear').sort((a, b) => (ORDER[a.kind] ?? 3) - (ORDER[b.kind] ?? 3))); // very close first
      tickers.clear.reset();
      tickers.unsure.reset();
      tab = clear.length || !unsure.length ? 'clear' : 'unsure';
    } catch (err) {
      error = err.message;
    } finally {
      loading = false;
    }
  }

  /** Copies of the same song next to each other, where the first of them is. */
  function together(list) {
    const songs = new Map();
    for (const p of list) {
      const key = p.song ?? p.id;
      songs.set(key, [...(songs.get(key) ?? []), p]);
    }
    return [...songs.values()].flat();
  }
  /** How many rows of the list are the same song as `p`. */
  const copies = (list, p) => (p.song ? list.filter((o) => o.song === p.song).length : 1);

  const close = () => (ui.review = false);

  function onclose() {
    preview = null;
    close();
  }

  /** 'all' | 'none' | 'invert' | a kind (select just those). */
  function setAll(list, which) {
    for (const p of list) p.on = which === 'invert' ? !p.on : which === 'all' || p.kind === which;
  }
  const count = (list, kind) => list.filter((p) => p.kind === kind).length;

  /** Click a row to tick it; Shift-click ticks (or unticks) everything since the last click. */
  function tick(list, i, on, e) {
    tickers[tab].set(list, i, on, e, (p, v) => (p.on = v));
  }

  function onkeydown(e) {
    if (!isSelectAll(e)) return;
    e.preventDefault();
    setAll(tab === 'clear' ? clear : unsure, 'all');
  }

  async function link(list) {
    const res = await api('/autolink/link', { method: 'POST', body: { links: list.map((p) => ({ id: p.id, value: p.pick })) } });
    jobs.update(res.job);
    await store.refresh();
    toast(`Linked ${fmtCount(res.linked)} ${res.linked === 1 ? 'track' : 'tracks'} to ${meta.label}`);
    return res.linked;
  }

  async function linkClear() {
    saving = true;
    error = '';
    try {
      clearDone = await link(clearChosen);
      clear = clear.filter((p) => !p.on);
      if (unsure.length) tab = 'unsure';
      else close();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }

  async function linkUnsure() {
    saving = true;
    error = '';
    try {
      await link(unsureChosen);
      unsure = unsure.filter((p) => !p.on);
      if (!unsure.length && !clear.length) close();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }

  async function discard() {
    try {
      await jobs.discard();
      close();
    } catch (err) {
      error = err.message;
    }
  }
</script>

{#snippet video(v, p)}
  <button class={['thumb', source, { on: preview?.id === v.id }]} title="Preview" onclick={() => (preview = v)}>
    {#if v.thumb}<img src={v.thumb} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={(e) => (e.currentTarget.style.visibility = 'hidden')} />{/if}
    {#if v.seconds}<span class="len">{fmtTime(v.seconds)}</span>{/if}
    <span class="play"><Icon name="play" /></span>
  </button>
  {#if p.candidates.length > 1 && p.kind !== 'clear'}
    <select class="input pick" bind:value={p.pick} onchange={() => ((p.on = true), (preview = pickOf(p)))} aria-label="Video for {p.title}">
      {#each p.candidates as c (c.id)}
        <option value={c.id}>{c.title} · {c.sub}{c.seconds ? ` · ${fmtTime(c.seconds)}` : ''} ({c.by.join(', ')})</option>
      {/each}
    </select>
  {:else}
    <span class="vmeta">
      <b>{v.title}</b>
      <small>{v.sub}{v.seconds ? ` · ${fmtTime(v.seconds)}` : ''} · {v.by.join(', ')}</small>
    </span>
  {/if}
{/snippet}

{#snippet rows(list)}
  <ul class="list">
    {#each list as p, i (p.id)}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <li
        class={['row', { skip: !p.on, joined: p.song && list[i - 1]?.song === p.song }]}
        onclick={(e) => !onControl(e) && tick(list, i, !p.on, e)}
        onmousedown={(e) => e.shiftKey && e.preventDefault()}
      >
        <input type="checkbox" checked={p.on} onclick={(e) => tick(list, i, e.currentTarget.checked, e)} aria-label="Link {p.title}" />
        <span class="track">
          <b>{p.title}</b>
          <small>{[p.artist, p.album].filter(Boolean).join(' · ')}</small>
          {#if p.kind !== 'clear'}
            <span class={['kind', p.kind]}>{KINDS[p.kind] ?? p.kind}</span>
          {/if}
          {#if copies(list, p) > 1}
            <span class="kind copy" title="These are copies of one song, so they get the same suggestions. Each has its own tick.">
              Same song, {copies(list, p)} copies
            </span>
          {/if}
          {#if p.replaces}
            <span
              class="kind replaces"
              title={source === 'youtube'
                ? `Its current video won’t play here: ${youtubeReason({ youtube_status: p.replaces })}`
                : `Its current Spotify link won’t play: ${spotifyReason({ spotify_status: p.replaces })}`}
            >
              Replaces a link that won’t play
            </span>
          {/if}
        </span>
        <span class="vid">{@render video(pickOf(p), p)}</span>
      </li>
    {/each}
  </ul>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class="review"
  aria-label="Review {meta.label} matches"
  {onclose}
  {onkeydown}
  onclick={(e) => e.target === dialog && close()}
>
  {#if open}
    <div class="wrap">
      <header>
        <div>
          <h2><span class="logo" style:color={meta.color}><Icon name={meta.icon} /></span>Auto-link {meta.label}</h2>
          {#if job}
            <p class="sub">
              Matches for {job.label}{job.status === 'running' ? ` (still searching: ${fmtCount(job.done)} / ${fmtCount(job.total)})` : ''}
              {#if job.none}· {fmtCount(job.none)} had no match{/if}
            </p>
          {/if}
        </div>
        <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      {#if !loading && (clear.length || unsure.length || clearDone)}
        <div class="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'clear'} class={['tab', { on: tab === 'clear' }]} onclick={() => (tab = 'clear')}>
            {#if clearDone}<Icon name="check" />{/if}Clear matches <b>{fmtCount(clear.length)}</b>
          </button>
          <button role="tab" aria-selected={tab === 'unsure'} class={['tab', { on: tab === 'unsure' }]} onclick={() => (tab = 'unsure')}>
            Unsure <b>{fmtCount(unsure.length)}</b>
          </button>
        </div>
      {/if}

      <div class="body">
        <div class="main">
          {#if loading}
            <p class="intro">Loading matches…</p>
          {:else if tab === 'clear'}
            <p class="intro">
              {#if source === 'spotify'}
                Same title and artist, the same version (not a live/remix/cover one) and, when the length is known, the same
                length. Click a cover to preview it.
              {:else if source === 'bandcamp'}
                Same title, credited to the same artist, the same version (not a live/remix/demo one) and, when both lengths are
                known, the same length. Click a cover to preview it.
              {:else}
                Credited to the artist, an official-looking upload (an “Artist - Topic” channel, “Artist - Title”, or the
                artist’s own channel) and not a live/cover/remix version. Click a thumbnail to preview it.
              {/if}
            </p>
            {#if clearDone}<p class="done"><Icon name="check" />Linked {fmtCount(clearDone)} {clearDone === 1 ? 'track' : 'tracks'}.</p>{/if}
            {#if clear.length}
              <div class="tools">
                <button class="btn ghost sm" onclick={() => setAll(clear, 'all')}>Select all</button>
                <button class="btn ghost sm" onclick={() => setAll(clear, 'none')}>Select none</button>
                <button class="btn ghost sm" onclick={() => setAll(clear, 'invert')}>Invert</button>
                <span class="picked">{fmtCount(clearChosen.length)} of {fmtCount(clear.length)} selected</span>
                <span class="how" title="Click a row to tick or untick it; Shift-click to do the same to every row since the last one you clicked; Ctrl/⌘+A ticks all">Shift-click: a range</span>
              </div>
              {@render rows(clear)}
            {:else if !clearDone}
              <p class="intro">No clear matches{unsure.length ? '; have a look at the unsure ones.' : '.'}</p>
            {/if}
          {:else}
            <p class="intro">
              The best guess is picked for each; choose another from its list, or untick it. <b>Very close</b> ones (the title’s words
              in order, the artist nearly the same, and the same length) come first; they and <b>artist match</b> ones (the artist
              matches but something else doesn’t, like the length or the version) start ticked; <b>title only</b> ones don’t.
            </p>
            {#if unsure.length}
              <div class="tools">
                <button class="btn ghost sm" onclick={() => setAll(unsure, 'all')}>Select all</button>
                <button class="btn ghost sm" onclick={() => setAll(unsure, 'none')}>Select none</button>
                <button class="btn ghost sm" onclick={() => setAll(unsure, 'invert')}>Invert</button>
                {#each ['veryclose', 'close', 'weak'] as k (k)}
                  {#if count(unsure, k)}
                    <button class="btn ghost sm" onclick={() => setAll(unsure, k)} title="Select only these">
                      {ONLY[k]} ({fmtCount(count(unsure, k))})
                    </button>
                  {/if}
                {/each}
                <span class="picked">{fmtCount(unsureChosen.length)} of {fmtCount(unsure.length)} selected</span>
                <span class="how" title="Click a row to tick or untick it; Shift-click to do the same to every row since the last one you clicked; Ctrl/⌘+A ticks all">Shift-click: a range</span>
              </div>
              {@render rows(unsure)}
            {:else}
              <p class="intro">Nothing unsure left.</p>
            {/if}
          {/if}
          {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
        </div>

        <aside class="preview">
          {#if preview && source === 'bandcamp'}
            {#if preview.thumb}
              <img
                class="cover"
                src={preview.thumb.replace(/_\d+\.jpg$/, '_10.jpg')}
                alt=""
                referrerpolicy="no-referrer"
                onerror={(e) => (e.currentTarget.style.display = 'none')}
              />
            {/if}
            <p class="ptitle">{preview.title}</p>
            <p class="pmeta">{preview.sub}{preview.seconds ? ` · ${fmtTime(preview.seconds)}` : ''}</p>
            {#if stream}
              <audio class="audio" src={stream} controls {@attach (el) => void el.play().catch(() => {})}></audio>
            {:else if streamError}
              <p class="pmeta warn">Can’t preview this one here ({streamError}).</p>
            {:else}
              <p class="pmeta">Loading the preview…</p>
            {/if}
            <a class="open" href={sourceHref('bandcamp', preview.id)} target="_blank" rel="noopener noreferrer"><Icon name="external" />Open on Bandcamp</a>
          {:else if preview}
            {#key preview.id}
              <div class="player">
                <iframe
                  src={embed(preview.id)}
                  title={preview.title}
                  allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                  allowfullscreen
                  referrerpolicy="strict-origin-when-cross-origin"
                ></iframe>
              </div>
            {/key}
            <p class="ptitle">{preview.title}</p>
            <p class="pmeta">{preview.sub}{preview.seconds ? ` · ${fmtTime(preview.seconds)}` : ''}</p>
          {:else}
            <div class="empty"><Icon name={meta.icon} /><span>Click a {source === 'youtube' ? 'thumbnail' : 'cover'} to preview it here</span></div>
          {/if}
        </aside>
      </div>

      <footer>
        <button class="btn ghost danger-text" onclick={discard} title="Throw these matches away">Discard</button>
        <span class="spacer"></span>
        <button class="btn ghost" onclick={close}>Close</button>
        {#if tab === 'clear' && clearChosen.length}
          <button class="btn primary" disabled={saving} onclick={linkClear}>
            Link {fmtCount(clearChosen.length)} {clearChosen.length === 1 ? 'track' : 'tracks'}{unsure.length ? ', then review unsure' : ''}
          </button>
        {:else if tab === 'unsure' && unsure.length}
          <button class="btn primary" disabled={saving || !unsureChosen.length} onclick={linkUnsure}>
            Link {fmtCount(unsureChosen.length)} unsure {unsureChosen.length === 1 ? 'track' : 'tracks'}
          </button>
        {/if}
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .review {
    width: min(1180px, calc(100vw - 24px));
    height: min(820px, calc(var(--room) - 32px));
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
    color: #ff4e45;
    font-size: 22px;
  }
  .sub {
    margin: 4px 0 0;
    color: var(--text-2);
    font-size: 13px;
  }
  .tabs {
    display: flex;
    gap: 4px;
    margin: 6px 24px 0;
    border-bottom: 1px solid var(--border);
  }
  .tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 9px 12px;
    margin-bottom: -1px;
    border-bottom: 2px solid transparent;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 600;
  }
  .tab b {
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--panel-2);
    font-size: 11.5px;
  }
  .tab.on {
    border-bottom-color: var(--accent);
    color: var(--text);
  }
  .tab :global(svg) {
    color: #5fd38d;
  }

  .body {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) 360px;
    gap: 18px;
    min-height: 0;
    padding: 0 24px;
  }
  .main {
    min-height: 0;
    overflow-y: auto;
    padding: 4px 4px 12px 0;
  }
  .intro {
    margin: 10px 0 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.6;
  }
  .done {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 12px 0 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(95 211 141 / 0.1);
    color: #7fe0a6;
    font-size: 13px;
  }
  .how {
    color: var(--text-3);
    font-size: 12px;
    cursor: help;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 14px 0 8px;
  }
  .picked {
    margin-left: auto;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .list {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--border);
    border-radius: 12px;
  }
  .row {
    display: grid;
    grid-template-columns: auto minmax(0, 0.8fr) minmax(0, 1.4fr);
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    content-visibility: auto;
    contain-intrinsic-size: auto 72px;
  }
  .row + .row {
    border-top: 1px solid var(--border);
  }
  .row.joined {
    border-top-style: dashed;
  }
  .row.skip > :not(input) {
    opacity: 0.45;
  }
  .row input[type='checkbox'] {
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }
  .track {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .track b,
  .track small,
  .vmeta b,
  .vmeta small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .track b {
    font-size: 13px;
    font-weight: 600;
  }
  .track small,
  .vmeta small {
    color: var(--text-3);
    font-size: 12px;
  }
  .kind {
    align-self: flex-start;
    margin-top: 3px;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
  }
  .kind.close {
    background: rgb(139 123 255 / 0.15);
    color: var(--accent-2);
  }
  .kind.copy {
    background: var(--panel-2);
    color: var(--text-2);
  }
  .kind.replaces {
    background: color-mix(in srgb, var(--warn) 14%, transparent);
    color: var(--warn);
  }
  .kind.weak {
    background: rgb(245 181 68 / 0.12);
    color: var(--warn);
  }
  .kind.veryclose {
    background: rgb(95 211 141 / 0.14);
    color: #7fe0a6;
  }
  .row {
    cursor: pointer;
  }
  .vid {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .vmeta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .vmeta b {
    font-size: 13px;
    font-weight: 500;
  }
  .thumb {
    position: relative;
    flex: none;
    width: 96px;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: 6px;
    background: var(--panel-2);
  }
  .thumb.on {
    box-shadow: 0 0 0 2px var(--accent);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .len {
    position: absolute;
    right: 3px;
    bottom: 3px;
    padding: 0 4px;
    border-radius: 3px;
    background: rgb(0 0 0 / 0.8);
    color: #fff;
    font-size: 10px;
    font-weight: 600;
  }
  .play {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.35);
    color: #fff;
    font-size: 18px;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .thumb:hover .play {
    opacity: 1;
  }
  .input.pick {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0 8px;
    font-size: 12.5px;
  }

  .preview {
    min-height: 0;
    padding-top: 10px;
  }
  .player {
    overflow: hidden;
    border-radius: 12px;
    background: #000;
    aspect-ratio: 16 / 9;
  }
  .review:has(.thumb.spotify) .player {
    aspect-ratio: auto;
    height: 152px;
    background: transparent;
  }
  .thumb.spotify,
  .thumb.bandcamp {
    width: 54px;
    aspect-ratio: 1;
  }
  /* Bandcamp previews: the cover and an audio player. */
  .preview .cover {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    border-radius: 12px;
    object-fit: cover;
    background: var(--panel-2);
  }
  .preview .audio {
    width: 100%;
    margin-top: 8px;
  }
  .preview .warn {
    color: var(--warn);
  }
  .preview .open {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
    color: var(--accent-2);
    font-size: 12.5px;
  }
  .player iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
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
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 12px 0 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(255 93 108 / 0.1);
    color: #ff9aa4;
    font-size: 13px;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
  }
  .spacer {
    flex: 1;
  }
  @media (max-width: 900px) {
    .body {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(0, 1fr);
    }
    .preview {
      order: -1;
    }
    .row {
      grid-template-columns: auto minmax(0, 1fr);
    }
    .vid {
      grid-column: 2;
    }
  }
  /* A phone: the link button gets a line of its own (its text is too long to sit beside the others). */
  @media (max-width: 560px) {
    footer {
      flex-wrap: wrap;
      padding: 12px 16px 16px;
    }
    footer .primary {
      flex: 1 0 100%;
      order: -1;
      min-width: 0;
      height: auto;
      min-height: 38px;
      white-space: normal;
    }
  }
</style>
