<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui, searchLinks } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { api } from '../lib/api.js';
  import { toast } from '../lib/toast.svelte.js';
  import { sourceMeta, sourceHref, searchUrl, spotifyBlocked, spotifyReason } from '../lib/sources.js';
  import { fmtTime, hue, playlistHref } from '../lib/util.js';
  import { browseLocalFile, confirmDeleteTracks, findSpotifyVersion } from '../lib/actions.js';

  let dialog = $state();
  let titleInput = $state();
  let form = $state({ title: '', artist: '', album: '', duration: '', local: '', spotify: '' });
  let note = $state('');
  let error = $state('');
  let saving = $state(false);
  let looking = $state(false);

  const req = $derived(ui.track);
  const isNew = $derived(req?.mode === 'new');
  const track = $derived(req?.mode === 'edit' ? req.track : null);
  const locked = $derived(Boolean(track?.locked));
  const links = $derived(store.linkSources.map((s) => ({ s, meta: sourceMeta(s) })));
  const spotifyHref = $derived(track ? sourceHref('spotify', track.spotify) : null);
  const target = $derived(isNew && req.playlistId ? store.playlistName(req.playlistId) : '');
  const spotifyMeta = sourceMeta('spotify');
  /** The saved Spotify link won't play here (and hasn't been changed in the form). */
  const blocked = $derived.by(() => {
    const live = track && (store.byId.get(track.id) ?? track);
    return live && spotifyBlocked(live) && form.spotify.trim() === live.spotify ? spotifyReason(live) : '';
  });

  function findAnother() {
    const t = track;
    close();
    findSpotifyVersion(t);
  }
  const localMeta = sourceMeta('local');

  const localNote = $derived.by(() => {
    const v = (form.local ?? '').trim();
    if (!v) return { kind: '', text: `Not linked. Browse your local music folder (${store.info.musicDir}) or paste a path.` };
    if (!track || v !== track.local) return { kind: '', text: 'Paths inside your local music folder are saved relative to it.' };
    if (track.local_status === 'ok') return { kind: 'ok', text: 'File found.' };
    if (track.local_status === 'unsupported') return { kind: 'warn', text: 'Browsers can’t play this file type.' };
    return { kind: 'warn', text: 'File not found. Browse to fix the link.' };
  });

  const len = (sec) => (Number(sec) > 0 ? fmtTime(Number(sec)) : '');

  $effect(() => {
    const r = ui.track;
    if (!r) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      const src = r.mode === 'edit' ? r.track : (r.draft ?? {});
      const next = {
        title: src.title ?? '',
        artist: src.artist ?? '',
        album: src.album ?? '',
        duration: len(src.duration),
        local: src.local ?? '',
        spotify: src.spotify ?? '',
      };
      for (const s of store.linkSources) next[s] = src[s] ?? '';
      form = next;
      note = r.note ?? '';
      error = '';
      saving = false;
      looking = false;
      if (!dialog.open) dialog.showModal();
      if (!(r.mode === 'edit' && r.track.locked)) titleInput?.focus();
    });
  });

  const close = () => (ui.track = null);

  /** Fills in details that are still empty from a file's tags / a link's page. */
  async function suggest(load, message) {
    looking = true;
    error = '';
    try {
      const d = await load();
      let filled = false;
      for (const k of ['title', 'artist', 'album']) {
        if (!form[k].trim() && d[k]) {
          form[k] = d[k];
          filled = true;
        }
      }
      if (!form.duration && Number(d.duration) > 0) form.duration = len(d.duration);
      for (const k of ['youtube', 'bandcamp', 'spotify']) if (d[k] && !form[k]) form[k] = d[k];
      if (d.existing) note = `Heads-up: “${d.existing.title}” in your library already uses this.`;
      else if (filled) note = message;
    } catch (err) {
      error = err.message;
    } finally {
      looking = false;
    }
  }

  async function browse() {
    const file = await browseLocalFile(track, form.local);
    if (file == null) return;
    form.local = file;
    if (isNew) {
      await suggest(
        async () => (await api('/inspect/local', { method: 'POST', body: { paths: [file] } }))[0],
        'Filled in from the file’s tags. Change anything you like, then Save.',
      );
    }
  }

  /** In-page YouTube / Bandcamp search; the pick becomes the link (and fills an empty new track). */
  async function findIn(source) {
    const pick = await searchLinks(source, {
      query: `${form.artist} ${form.title}`.trim(),
      track: { title: form.title, artist: form.artist, album: form.album },
    });
    if (!pick) return;
    form[source] = pick.url;
    onLinkChange(source);
  }

  /** Pasting a link into an empty new track fills in its details. */
  function onLinkChange(s) {
    const url = form[s]?.trim();
    if (!isNew || !url || form.title.trim() || !['youtube', 'bandcamp', 'spotify'].includes(s)) return;
    suggest(
      async () => (await api(`/inspect/link?url=${encodeURIComponent(url)}`)).tracks[0],
      'Filled in from the link. Change anything you like, then Save.',
    );
  }

  async function submit(e) {
    e.preventDefault();
    if (!locked && !form.title.trim()) {
      error = 'Give the track a title.';
      titleInput?.focus();
      return;
    }
    const body = { ...form };
    if (locked) for (const k of ['title', 'artist', 'album', 'duration']) delete body[k];
    if (track?.spotifyLocked) delete body.spotify;
    saving = true;
    error = '';
    try {
      if (isNew) {
        await store.createTrack({ ...body, origin: req.origin ?? undefined, playlistId: req.playlistId ?? undefined });
        toast(target ? `Added “${form.title.trim()}” to “${target}”` : `Added “${form.title.trim()}”`);
      } else {
        await store.updateTrack(track.id, body);
        toast('Changes saved');
      }
      close();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }

  async function remove() {
    if (await confirmDeleteTracks([track])) close();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class="track-dialog"
  aria-label={isNew ? 'Add track' : 'Edit track'}
  onclose={close}
  onclick={(e) => e.target === dialog && close()}
>
  {#if req}
    <form onsubmit={submit} novalidate>
      <header>
        <div class="titles">
          <h2>{isNew ? (req.origin === 'local' ? 'Add local file' : 'Add a track') : locked ? 'Track details' : 'Edit track'}</h2>
          {#if target}<p class="sub">to <b>{target}</b></p>{:else if isNew}<p class="sub">to your library</p>{/if}
        </div>
        <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        {#if isNew && req.origin === 'local' && form.local}
          <p class="file" title={form.local}><Icon name="note" /><span><bdi>{form.local}</bdi></span></p>
        {/if}
        {#if locked}
          <p class="locked">
            <Icon name="lock" />
            <span><b>Imported from Spotify.</b> Its details can’t be changed, but you can link a local file and other sources.</span>
          </p>
        {/if}

        <div class="grid">
          <label class="field wide">
            <span>Title</span>
            <input class="input" bind:this={titleInput} bind:value={form.title} placeholder="Song title" disabled={locked} />
          </label>
          <label class="field">
            <span>Artist</span>
            <input class="input" bind:value={form.artist} placeholder="Artist" disabled={locked} />
          </label>
          <label class="field">
            <span>Album</span>
            <input class="input" bind:value={form.album} placeholder="Album" disabled={locked} />
          </label>
          <label class="field">
            <span>Length</span>
            <input class="input" bind:value={form.duration} placeholder="3:45" disabled={locked} />
          </label>
        </div>
        {#if note}<p class="note"><Icon name="sparkles" />{note}</p>{/if}

        <div class="section">Sources</div>
        <div class="sources">
          {#if track?.spotifyLocked}
            <div class="source">
              <span class={['src', spotifyHref ? 'on' : 'off']} style:--c={spotifyMeta.color} title="Spotify"><Icon name="spotify" /></span>
              {#if spotifyHref}
                <a class="value" href={spotifyHref} target="_blank" rel="noopener noreferrer">
                  <span>{spotifyHref.replace(/^https:\/\//, '')}</span><Icon name="external" />
                </a>
              {:else}
                <span class="value muted">Not on Spotify: a local file in your Spotify library</span>
              {/if}
            </div>
          {:else}
            <div class="source">
              <span class="src on" style:--c={spotifyMeta.color} title="Spotify"><Icon name="spotify" /></span>
              <input
                class="input"
                bind:value={form.spotify}
                onchange={() => onLinkChange('spotify')}
                placeholder={spotifyMeta.placeholder}
                aria-label="Spotify link"
                autocomplete="off"
                spellcheck="false"
              />
              <a
                class={['btn ghost sm side', { disabled: !searchUrl('spotify', form) }]}
                href={searchUrl('spotify', form)}
                target="_blank"
                rel="noopener noreferrer"
                title="Search Spotify for this track"
              >
                <Icon name="search" />Find
              </a>
            </div>
            {#if blocked}
              <p class="note warn">
                <Icon name="alert" />
                <span>
                  Spotify won’t play this link ({blocked}); it plays from your other sources instead. Paste another version’s link, or
                  <button type="button" class="linklike" onclick={findAnother}>find one automatically</button>.
                </span>
              </p>
            {/if}
          {/if}

          {#each links as { s, meta } (s)}
            <div class="source">
              <span class="src on" style:--c={meta.color} title={meta.label}><Icon name={meta.icon} /></span>
              <input
                class="input"
                bind:value={form[s]}
                onchange={() => onLinkChange(s)}
                placeholder={meta.placeholder ?? `${meta.label} link`}
                aria-label="{meta.label} link"
                autocomplete="off"
                spellcheck="false"
              />
              {#if s === 'youtube' || s === 'bandcamp'}
                <button type="button" class="btn ghost sm side" onclick={() => findIn(s)} title="Search {meta.label} without leaving the page">
                  <Icon name="search" />Find
                </button>
              {:else if meta.search}
                <a
                  class={['btn ghost sm side', { disabled: !searchUrl(s, form) }]}
                  href={searchUrl(s, form)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Search {meta.label} for this track"
                >
                  <Icon name="search" />Find
                </a>
              {/if}
            </div>
          {/each}

          <div class="source">
            <span class="src on" style:--c={localMeta.color} title="Local file"><Icon name={localMeta.icon} /></span>
            <input
              class="input mono"
              bind:value={form.local}
              placeholder="Artist/Album/01 - Song.flac"
              aria-label="Local file path"
              autocomplete="off"
              spellcheck="false"
            />
            <button type="button" class="btn ghost sm side" onclick={browse}><Icon name="folder" />Browse</button>
          </div>
          <p class={['hint', localNote.kind]}>
            {#if localNote.kind === 'warn'}<Icon name="alert" />{:else if localNote.kind === 'ok'}<Icon name="check" />{/if}
            {localNote.text}
          </p>
        </div>

        {#if track?.playlists.length}
          <div class="section">In {track.playlists.length === 1 ? '1 playlist' : `${track.playlists.length} playlists`}</div>
          <div class="chips">
            {#each track.playlists.map((id) => ({ id, name: store.playlistName(id) })) as p (p.id)}
              <a class="chip" href={playlistHref(p.id)} style:--h={hue(p.name)} onclick={close}>{p.name}</a>
            {/each}
          </div>
        {/if}

        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        {#if track}
          <button type="button" class="btn ghost danger-text" onclick={remove}><Icon name="trash" />Delete</button>
        {/if}
        <span class="spacer"></span>
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button type="submit" class="btn primary" disabled={saving || looking}>
          {looking ? 'Looking up…' : 'Save'}
        </button>
      </footer>
    </form>
  {/if}
</dialog>

<style>
  .track-dialog {
    width: min(620px, calc(100vw - 24px));
  }
  form {
    display: flex;
    flex-direction: column;
    max-height: calc(100dvh - 34px);
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    padding: 20px 16px 6px 24px;
  }
  h2 {
    margin: 4px 0 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .sub {
    margin: 3px 0 0;
    color: var(--text-2);
    font-size: 13px;
  }
  .sub b {
    color: var(--text);
    font-weight: 600;
  }
  .body {
    overflow-y: auto;
    padding: 10px 24px 8px;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 16px 24px 20px;
    border-top: 1px solid var(--border);
  }
  .spacer {
    flex: 1;
  }

  .file {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 14px;
    padding: 8px 12px;
    border-radius: 10px;
    background: rgb(245 181 68 / 0.08);
    box-shadow: inset 0 0 0 1px rgb(245 181 68 / 0.22);
    color: var(--text-2);
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 12px;
  }
  .file :global(svg) {
    flex: none;
    color: var(--warn);
  }
  .file span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl; /* ellipsize the start, keep the file name */
    text-align: left;
  }
  .file bdi {
    direction: ltr;
  }
  .locked {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin: 0 0 16px;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(30 215 96 / 0.08);
    box-shadow: inset 0 0 0 1px rgb(30 215 96 / 0.2);
    color: var(--text-2);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .locked :global(svg) {
    margin-top: 2px;
    color: #1ed760;
  }
  .locked b {
    color: var(--text);
    font-weight: 600;
  }

  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr 96px;
    gap: 12px;
  }
  .wide {
    grid-column: 1 / -1;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .field > span {
    color: var(--text-2);
    font-size: 12px;
    font-weight: 600;
  }
  .note {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 12px 0 0;
    color: var(--accent-2);
    font-size: 12.5px;
  }
  .note.warn {
    align-items: flex-start;
    margin: -2px 0 4px 40px;
    color: var(--warn);
    line-height: 1.45;
  }
  .note.warn > :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .linklike {
    padding: 0;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .linklike:hover {
    color: var(--text);
  }

  .section {
    margin: 22px 0 10px;
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.09em;
    text-transform: uppercase;
  }
  .sources {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .source {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .source .src {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    font-size: 18px;
  }
  .value {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: 40px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px dashed var(--border-2);
    color: var(--text-2);
    font-size: 13px;
  }
  .value span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  a.value:hover {
    color: var(--text);
    border-style: solid;
  }
  .value.muted {
    color: var(--text-3);
  }
  .side {
    flex: none;
    width: 92px;
  }
  .side.disabled {
    opacity: 0.35;
    pointer-events: none;
  }
  .mono {
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 12.5px;
  }
  .hint {
    margin: 0 0 0 50px;
    color: var(--text-3);
    font-size: 12px;
    line-height: 1.6;
  }
  .hint :global(svg) {
    display: inline-block;
    margin: 0 4px -2px 0;
  }
  .hint.warn {
    color: var(--warn);
  }
  .hint.ok {
    color: #5fd38d;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .chip {
    padding: 4px 11px;
    border-radius: 999px;
    border: 1px solid hsl(var(--h) 60% 60% / 0.25);
    background: hsl(var(--h) 60% 50% / 0.14);
    color: hsl(var(--h) 85% 82%);
    font-size: 12.5px;
    font-weight: 500;
    transition: background 0.15s;
  }
  .chip:hover {
    background: hsl(var(--h) 60% 50% / 0.26);
  }

  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 16px 0 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(255 93 108 / 0.1);
    color: #ff9aa4;
    font-size: 13px;
  }

  @media (max-width: 560px) {
    header {
      padding: 16px 10px 6px 16px;
    }
    .body {
      padding: 8px 16px;
    }
    .grid {
      grid-template-columns: 1fr 1fr;
    }
    .side {
      width: auto;
      padding: 0 10px;
    }
    .hint {
      margin-left: 0;
    }
  }
</style>
