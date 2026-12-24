<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui, ask, pickPath } from '../lib/ui.svelte.js';
  import { api } from '../lib/api.js';
  import { toast } from '../lib/toast.svelte.js';
  import { plays } from '../lib/listening.svelte.js';
  import { fmtCount } from '../lib/util.js';

  /**
   * Adding your Spotify listening history to Stats (optional): how to get it from Spotify, then
   * the zip (or its JSON files) picked in the file picker, what it would add, and adding it.
   * The plays added can be taken out again. Server side: spotifyhistory.js.
   */
  const FOLDER_KEY = 'playlister:history-folder';
  let dialog = $state();
  let step = $state('start'); // 'start' | 'reading' | 'ready'
  let files = $state.raw([]); // the picked paths
  let preview = $state.raw(null);
  let info = $state.raw(null); // { plays, first, last } already added
  let busy = $state(false);
  let error = $state('');

  $effect(() => {
    if (!ui.history) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      step = 'start';
      files = [];
      preview = null;
      busy = false;
      error = '';
      if (!dialog.open) dialog.showModal();
      loadInfo();
    });
  });

  async function loadInfo() {
    try {
      info = await api('/plays/spotify', { background: true });
    } catch {}
  }

  const close = () => (ui.history = false);
  const plural = (n, w, many = `${w}s`) => `${fmtCount(n)} ${n === 1 ? w : many}`;
  const day = (iso) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const span = (a, b) => (a && b ? (day(a) === day(b) ? day(a) : `${day(a)} – ${day(b)}`) : '');
  const nameOf = (p) => String(p).split(/[\\/]/).pop();
  function hours(sec) {
    const h = sec / 3600;
    return h >= 10 ? `${fmtCount(Math.round(h))} hours` : h >= 1 ? `${Math.round(h * 10) / 10} hours` : `${Math.round(sec / 60)} minutes`;
  }

  function startFolder() {
    try {
      return localStorage.getItem(FOLDER_KEY) || '~/Downloads';
    } catch {
      return '~/Downloads';
    }
  }

  async function choose() {
    const picked = await pickPath({
      mode: 'file',
      scope: 'fs',
      show: 'export',
      multiple: true,
      confirm: 'Use',
      title: 'Choose your Spotify data',
      subtitle: 'my_spotify_data.zip, or the history files in it. Have both downloads? Pick both.',
      start: startFolder(),
    });
    if (!picked?.length || !ui.history) return;
    try {
      localStorage.setItem(FOLDER_KEY, picked[0].replace(/[\\/][^\\/]*$/, '') || '/');
    } catch {}
    files = picked;
    await read();
  }

  async function read() {
    step = 'reading';
    error = '';
    try {
      const p = await api('/plays/spotify/preview', { method: 'POST', body: { files }, background: true });
      if (!ui.history) return;
      preview = p;
      step = 'ready';
    } catch (err) {
      error = err.message;
      step = 'start';
    }
  }

  async function add() {
    busy = true;
    error = '';
    try {
      const r = await api('/plays/spotify', { method: 'POST', body: { files }, background: true });
      plays.saved++;
      toast(r.added ? `Added ${plural(r.added, 'play')} from your Spotify history to Stats` : 'Nothing new: every play in these files was already in Stats');
      close();
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }

  async function remove() {
    const ok = await ask({
      title: 'Take your Spotify history out of Stats?',
      message: `The ${plural(info.plays, 'play')} added from Spotify’s history are removed from Stats. What you’ve played in Playlister stays. You can add them again from the same files.`,
      confirm: 'Take out',
      danger: true,
    });
    if (!ok) return;
    busy = true;
    error = '';
    try {
      const r = await api('/plays/spotify', { method: 'DELETE', background: true });
      plays.saved++;
      toast(`Took ${plural(r.removed, 'play')} from Spotify’s history out of Stats`);
      await loadInfo();
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }

  const left = $derived(
    preview
      ? [
          preview.short && `${fmtCount(preview.short)} under 30 seconds`,
          preview.private && `${fmtCount(preview.private)} from private sessions`,
          preview.other && `${fmtCount(preview.other)} podcast episodes, audiobooks and videos`,
        ].filter(Boolean)
      : [],
  );
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="history" aria-label="Add your Spotify listening history" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.history}
    <div class="wrap">
      <header>
        <div>
          <h2><span class="logo"><Icon name="spotify" /></span>Add your Spotify listening history</h2>
          {#if step === 'ready'}
            <p class="sub">From <b>{files.map(nameOf).join(', ')}</b>. Only Stats changes: your library and playlists stay as they are.</p>
          {:else}
            <p class="sub">
              Stats counts what you play in Playlister. Add what you’ve played on Spotify too, back to when you joined. It’s optional, and only
              Stats changes: your library and playlists stay as they are.
            </p>
          {/if}
        </div>
        <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        {#if step === 'ready'}
          <div class="found">
            <b class="big">{preview.added ? plural(preview.added, 'play') : 'Nothing new'}</b>
            <span>
              {#if preview.added}
                to add: {hours(preview.seconds)} of listening{preview.first ? `, ${span(preview.first, preview.last)}` : ''}
              {:else}
                every play in {files.length === 1 ? 'this file' : 'these files'} is already in Stats
              {/if}
            </span>
          </div>
          <ul class="facts">
            {#if preview.added}
              <li>
                <Icon name="check" />
                {fmtCount(preview.matched)} of them {preview.matched === 1 ? 'is a track' : 'are tracks'} in your library; the rest count by title and artist.
              </li>
            {/if}
            {#if preview.already}
              <li><Icon name="check" />{plural(preview.already, 'play')} already in Stats, so not counted twice.</li>
            {/if}
            {#if left.length}
              <li class="muted"><Icon name="x" />Left out: {left.join(', ')}.</li>
            {/if}
          </ul>
          <details class="read">
            <summary>Read {plural(preview.files.length, 'file')}</summary>
            <ul>
              {#each preview.files as f (f.name)}
                <li>{f.name} <small>{f.kind === 'extended' ? 'extended history' : 'past year'} · {plural(f.streams, 'entry', 'entries')}</small></li>
              {/each}
            </ul>
          </details>
          {#if preview.ignored.length}
            <p class="note warn">
              <Icon name="alert" />
              <span>Skipped {preview.ignored.map((x) => `${x.name} (${x.why})`).join('; ')}.</span>
            </p>
          {/if}
        {:else if step === 'reading'}
          <div class="state"><span class="spinner" aria-hidden="true"></span>Reading {files.length === 1 ? nameOf(files[0]) : plural(files.length, 'file')}…</div>
        {:else}
          {#if info?.plays}
            <div class="have">
              <Icon name="check" />
              <span>
                <b>{plural(info.plays, 'play')} from Spotify</b> in Stats so far, {span(info.first, info.last)}. Add a newer download any time: plays
                already in Stats aren’t counted twice.
              </span>
              <button class="btn ghost sm" disabled={busy} onclick={remove}>Take out…</button>
            </div>
          {/if}

          <h3>Get your history from Spotify</h3>
          <ol class="steps">
            <li>
              Sign in at
              <a href="https://www.spotify.com/account/privacy/" target="_blank" rel="noopener noreferrer">spotify.com → Account → Privacy settings</a>.
            </li>
            <li>
              Under <b>Download your data</b>, tick
              <ul class="kinds">
                <li><b>Extended streaming history</b> for everything since you joined (this one can take up to 30 days), or</li>
                <li><b>Account data</b> for the past year (usually ready within a few days; it also has your playlists).</li>
              </ul>
              Press <b>Request data</b>, then confirm the email Spotify sends you.
            </li>
            <li>When it’s ready, Spotify emails you a link. Download the file, <code>my_spotify_data.zip</code>, to the computer Playlister runs on.</li>
            <li>
              Press <b>Choose files</b> and pick that zip. There’s no need to unzip it. Already unzipped? Pick
              <code>StreamingHistory_music_0.json</code> (in <b>Spotify Account Data</b>) or any <code>Streaming_History_Audio_….json</code> (in
              <b>Spotify Extended Streaming History</b>): the other history files beside it are read too.
            </li>
          </ol>
          <p class="note">
            Playlister keeps when you played each track, for how long, and its title, artist and album. It ignores everything else in the files, such as
            IP addresses, countries and devices. Podcasts, videos, private sessions and plays under 30 seconds are left out. A play that’s in both
            downloads, or that you played here through Spotify, counts once.
          </p>
        {/if}
        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        {#if step === 'ready'}
          <button class="btn ghost" disabled={busy} onclick={choose}>Choose other files</button>
          <span class="grow"></span>
          <button class="btn ghost" onclick={close}>Cancel</button>
          <button class="btn primary" disabled={busy || !preview.added} onclick={add}>
            {busy ? 'Adding…' : preview.added ? `Add ${plural(preview.added, 'play')}` : 'Nothing to add'}
          </button>
        {:else}
          <span class="grow"></span>
          <button class="btn ghost" onclick={close}>{info?.plays ? 'Close' : 'Cancel'}</button>
          <button class="btn primary" disabled={step === 'reading' || busy} onclick={choose}><Icon name="folder-open" />Choose files…</button>
        {/if}
      </footer>
    </div>
  {/if}
</dialog>

<style>
  .history {
    width: min(620px, calc(100vw - 24px));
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
    margin: 6px 0 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .sub b {
    color: var(--text);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .body {
    overflow-y: auto;
    padding: 4px 24px 8px;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.6;
  }
  h3 {
    margin: 14px 0 6px;
    color: var(--text);
    font-size: 13.5px;
    font-weight: 600;
  }
  b {
    color: var(--text);
    font-weight: 600;
  }
  a {
    color: var(--accent-2);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  code {
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--panel-2);
    color: var(--text);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .steps {
    margin: 0;
    padding-left: 20px;
  }
  .steps > li + li {
    margin-top: 6px;
  }
  .steps > li::marker {
    color: var(--text-3);
    font-weight: 600;
  }
  .kinds {
    margin: 4px 0;
    padding-left: 18px;
    list-style: disc;
  }
  .kinds li::marker {
    color: var(--text-3);
  }
  .have {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px 10px;
    margin-top: 8px;
    padding: 10px 12px;
    border-radius: 12px;
    background: rgb(30 215 96 / 0.07);
    box-shadow: inset 0 0 0 1px rgb(30 215 96 / 0.22);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .have > :global(svg) {
    flex: none;
    color: #1ed760;
  }
  .have .btn {
    flex: none;
  }
  .found {
    display: grid;
    gap: 2px;
    margin-top: 10px;
    padding: 14px 16px;
    border-radius: 14px;
    background: var(--panel-2);
  }
  .big {
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }
  .facts {
    display: grid;
    gap: 4px;
    margin: 12px 0 0;
    padding: 0;
    list-style: none;
  }
  .facts li {
    display: flex;
    gap: 8px;
  }
  .facts li > :global(svg) {
    flex: none;
    margin-top: 3px;
    color: #1ed760;
  }
  .facts li.muted > :global(svg) {
    color: var(--text-3);
  }
  .read {
    margin-top: 10px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .read summary {
    width: max-content;
    cursor: pointer;
  }
  .read summary:hover {
    color: var(--text-2);
  }
  .read ul {
    margin: 6px 0 0;
    padding-left: 18px;
  }
  .read li {
    overflow-wrap: anywhere;
  }
  .note {
    margin: 12px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .note.warn {
    display: flex;
    gap: 8px;
    color: var(--warn);
  }
  .note.warn > :global(svg) {
    flex: none;
    margin-top: 2px;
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
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .error {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 12px 0 0;
    color: var(--danger);
    font-size: 13px;
  }
  .error > :global(svg) {
    flex: none;
    margin-top: 3px;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    padding: 14px 24px 18px;
    border-top: 1px solid var(--border);
  }
  .grow {
    flex: 1;
  }
  @media (max-width: 520px) {
    header {
      padding: 16px 10px 6px 16px;
    }
    .body {
      padding: 4px 16px 8px;
    }
    footer {
      flex-wrap: wrap;
      padding: 12px 16px 14px;
    }
    .have {
      grid-template-columns: auto minmax(0, 1fr);
    }
    .have .btn {
      grid-column: 2;
      justify-self: start;
    }
  }
</style>
