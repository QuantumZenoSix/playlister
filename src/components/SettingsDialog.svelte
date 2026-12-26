<script>
  import { untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import Icon from './Icon.svelte';
  import SpotifySteps from './SpotifySteps.svelte';
  import ShareSettings from './ShareSettings.svelte';
  import { sourceMeta, spotifyBlocked } from '../lib/sources.js';
  import { DEFAULT_PLAY_ORDER, chosenPlayOrder, player, playerWindows, spotifyPlayback, setSpotifyPreviews, youtubeTrouble } from '../lib/player.svelte.js';
  import { retrySpotifySdk, spotifySdk, sdkUsable, setSdkOff } from '../lib/spotifysdk.svelte.js';
  import { ui, ask, pickPath } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtCount, fmtLeft } from '../lib/util.js';
  import { api } from '../lib/api.js';
  import { copies, gb } from '../lib/copies.svelte.js';
  import { auth, loadAuth, setPassword, signOut } from '../lib/auth.svelte.js';
  import {
    connectSpotifyAccount,
    disconnectSpotifyAccount,
    downloadBackup,
    exportTuneMyMusic,
    importSpotifyExport,
    openStartOver,
    restoreBackup,
  } from '../lib/actions.js';

  let dialog = $state();
  let musicDir = $state('');
  let sp = $state({ clientId: '', clientSecret: '' }); // Spotify API (secret is write-only)
  let error = $state('');
  let saving = $state(false);
  let withKey = $state(true); // put the credentials (the Spotify key and account) in downloaded backups
  let pw = $state({ current: '', next: '', busy: false, error: '' }); // the password section
  let order = $state([...DEFAULT_PLAY_ORDER]); // Playback: the order sources are tried in (saved as it changes)
  let orderMoves = $state(false); // (the list animates when you move a source, not when it's loaded as the window opens)
  let orderError = $state('');

  const info = $derived(store.info);
  const lib = $derived(info.library);
  const counts = $derived({
    local: store.tracks.filter((t) => t.local_status === 'ok').length,
    youtube: store.tracks.filter((t) => t.youtube).length,
    soundcloud: store.tracks.filter((t) => t.soundcloud).length,
    blocked: store.tracks.filter(spotifyBlocked).length,
    lengths: store.tracks.filter((t) => Number(t.duration) > 0).length,
  });
  const when = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');
  /** What "Include credentials" puts in a backup. (Never the password: it belongs to the install, and a restore doesn't change it.) */
  const credentials = $derived(
    [
      info.spotifyApi?.configured && 'the Spotify API key',
      info.spotifyUser?.connected && 'your Spotify account’s sign-in',
      info.sharing?.storage && 'the keys to where shared playlists go',
    ].filter(Boolean),
  );

  $effect(() => {
    if (!ui.settings) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      musicDir = store.info.musicDirChosen ?? store.info.musicDir; // (the setting: see the note when it isn't the one used)
      copies.refresh();
      sp = { clientId: '', clientSecret: '' };
      error = '';
      saving = false;
      pw = { current: '', next: '', busy: false, error: '' };
      orderMoves = false;
      order = [...chosenPlayOrder()];
      orderError = '';
      loadAuth();
      loadBackups();
      if (!dialog.open) dialog.showModal();
    });
  });

  const close = () => (ui.settings = false);

  // ── Playback: backup YouTube links (server/health.js) ───────────────────
  let backups = $state(null); // { on, added, unsure, none, left, perDay }
  let backupBusy = $state(false);
  async function loadBackups() {
    backups = await api('/links/backups', { background: true }).catch(() => null);
  }
  async function setBackups(on) {
    backupBusy = true;
    try {
      await store.saveSettings({ backupLinks: on });
      await loadBackups();
      if (on) {
        toast(`Looking for backup YouTube links: the first in a moment, then about ${fmtCount(backups?.perDay ?? 48)} a day`);
        store.followChanges(20_000); // (the first one, when it's linked)
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      backupBusy = false;
    }
  }
  async function removeBackups() {
    const n = backups?.added ?? 0;
    const ok = await ask({
      title: `Remove ${fmtCount(n)} backup ${n === 1 ? 'link' : 'links'}?`,
      message: `The YouTube ${n === 1 ? 'link' : 'links'} backup linking added (and you haven’t changed since) come off ${n === 1 ? 'its track' : 'their tracks'}, and aren’t looked for again.`,
      confirm: 'Remove them',
      danger: true,
    });
    if (!ok) return;
    try {
      const { removed } = await api('/links/backups/remove', { method: 'POST' });
      toast(`Removed ${fmtCount(removed)} backup YouTube ${removed === 1 ? 'link' : 'links'}`);
      await loadBackups();
    } catch (err) {
      toast(err.message, 'error');
    }
  }
  const days = (n, perDay) => Math.max(1, Math.ceil(n / Math.max(1, perDay)));

  // ── Playback: the order sources are tried in ────────────────────────────
  const ORDER_HINT = {
    spotify: 'full tracks through your Spotify account (connected with permission to play), or when you’re logged in to Spotify (Premium) in this browser; previews otherwise',
    youtube: 'the video, in the player window bottom right',
    bandcamp: 'streamed from Bandcamp',
    soundcloud: 'in SoundCloud’s player, bottom right',
    local: 'the file in your music folder (or its copy on this computer)',
  };
  /** Why a source goes last in this browser whatever the order (see playOrder in player.svelte.js). */
  const lastHere = (src) =>
    src === 'spotify' && spotifyPlayback.previews && !sdkUsable()
      ? 'Spotify only plays previews in this browser (see below)'
      : src === 'youtube' && youtubeTrouble.on
        ? 'YouTube isn’t starting videos here right now (often a “confirm you’re not a bot” check on a VPN)'
        : '';
  const usual = $derived(order.join() === DEFAULT_PLAY_ORDER.join());

  // Each change is saved at once; quick ones in a row are saved in turn (the newest last).
  let pendingOrder = null;
  let savingOrder = false;
  function setOrder(next) {
    orderMoves = true;
    order = next;
    orderError = '';
    pendingOrder = next;
    if (!savingOrder) flushOrder();
  }
  async function flushOrder() {
    savingOrder = true;
    try {
      while (pendingOrder) {
        const next = pendingOrder;
        pendingOrder = null;
        await store.saveSettings({ playOrder: next });
      }
    } catch (err) {
      pendingOrder = null;
      order = [...chosenPlayOrder()];
      orderError = err.message;
    } finally {
      savingOrder = false;
    }
  }
  function moveSource(i, by) {
    const next = [...order];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setOrder(next);
  }

  // Or drag them: with a mouse, by the whole row (not its buttons); by touch, by the grip, so
  // the rest of the list still scrolls. The others make room as it goes; dropping saves.
  let listEl = $state();
  let drag = $state(null); // { src, id, startY, grab, active, preview, ty }
  const shownOrder = $derived(drag?.preview ?? order);
  const dragging = (src) => Boolean(drag?.active && drag.src === src);

  function dragStart(e, src) {
    orderMoves = true;
    if (e.button !== 0 || e.target.closest('button')) return;
    if (e.pointerType !== 'mouse' && !e.target.closest('.grip')) return;
    const li = e.currentTarget;
    drag = { src, id: e.pointerId, startY: e.clientY, grab: e.clientY - li.getBoundingClientRect().top, active: false, preview: [...order], ty: 0 };
    li.setPointerCapture(e.pointerId);
  }
  function dragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.active) {
      if (Math.abs(e.clientY - drag.startY) < 4) return; // (a click, so far)
      drag.active = true;
    }
    e.preventDefault();
    // Where its top would be in the list, and the slot that puts it among the others: one it's
    // passed (its middle beyond the other's middle, where the other shows now: below the dragged
    // one, pushed down by it) comes before it. (Rows differ in height: measured as they stand.)
    const heights = new Map([...listEl.children].map((el) => [el.dataset.src, el.offsetHeight]));
    const gap = parseFloat(getComputedStyle(listEl).rowGap) || 0;
    const y = e.clientY - listEl.getBoundingClientRect().top - drag.grab;
    const middle = y + heights.get(drag.src) / 2;
    const others = drag.preview.filter((s) => s !== drag.src);
    const was = drag.preview.indexOf(drag.src); // (the others before it now)
    const self = heights.get(drag.src) + gap;
    let at = 0;
    let top = 0;
    while (at < others.length && top + (at >= was ? self : 0) + heights.get(others[at]) / 2 < middle) top += heights.get(others[at++]) + gap;
    const preview = [...others.slice(0, at), drag.src, ...others.slice(at)];
    if (preview.join() !== drag.preview.join()) drag.preview = preview;
    drag.ty = y - top; // (follows the pointer, from its slot)
  }
  function dragEnd(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const { active, preview } = drag;
    drag = null;
    if (active && preview.join() !== order.join()) setOrder(preview);
  }
  function dragCancel(e) {
    if (drag && e.pointerId === drag.id) drag = null;
  }

  /** Sets, changes or (with '') removes the password. */
  async function savePassword(next) {
    if (next && next.length < 8) return void (pw.error = 'Use at least 8 characters');
    pw.busy = true;
    pw.error = '';
    try {
      await setPassword(pw.current, next);
      toast(next ? (auth.required ? 'Password saved: everyone signs in with it now' : 'Password saved') : 'Password removed: only this computer can open Playlister now');
      pw = { current: '', next: '', busy: false, error: '' };
    } catch (err) {
      pw.error = err.message;
      pw.busy = false;
    }
  }

  async function browseMusic() {
    const p = await pickPath({
      mode: 'dir',
      scope: 'fs',
      show: 'dirs',
      title: 'Choose your local music folder',
      subtitle: 'The folder that holds your Artist / Album folders.',
      start: musicDir.trim() || null,
    });
    if (p) musicDir = p;
  }

  async function onRestore(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (file && (await restoreBackup(file))) close();
  }

  function startOver() {
    close();
    openStartOver();
  }

  async function removeSpotify() {
    if (info.spotifyUser?.connected) {
      const ok = await ask({
        title: 'Remove the Spotify API key?',
        message: 'Your Spotify account’s connection goes with it (it belongs to that key): to use them again, enter the key and connect your account again.',
        confirm: 'Remove',
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await store.saveSettings({ spotifyApi: null });
      toast('Spotify API key removed');
    } catch (err) {
      error = err.message;
    }
  }

  async function submit(e) {
    e.preventDefault();
    const changes = {};
    if (musicDir.trim() !== (store.info.musicDirChosen ?? store.info.musicDir)) changes.musicDir = musicDir.trim();
    if (sp.clientId.trim() || sp.clientSecret.trim()) {
      changes.spotifyApi = { clientId: sp.clientId.trim(), clientSecret: sp.clientSecret.trim() };
    }
    if (!Object.keys(changes).length) return close();
    saving = true;
    error = '';
    try {
      await store.saveSettings(changes);
      toast(changes.spotifyApi ? 'Saved: Spotify accepted the credentials' : 'Local music folder saved');
      close();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="settings" aria-label="Settings" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.settings}
    <form onsubmit={submit} novalidate>
      <header>
        <h2>Settings</h2>
        <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        <section>
          <h3><Icon name="folder" />Local music folder</h3>
          <div class="line">
            <input class="input mono" bind:value={musicDir} aria-label="Local music folder" spellcheck="false" />
            <button type="button" class="btn ghost sm side" onclick={browseMusic}><Icon name="folder" />Browse</button>
          </div>
          {#if info.musicDirChosen && info.musicDirFound}
            <p class="note">
              <Icon name="check" />In Docker, Playlister sees your music at <code>{info.musicDir}</code>, so that’s the one used. This
              folder isn’t there: it’s kept for running Playlister without Docker (or on the computer it’s from). Links are saved
              relative to the music folder, so they work in both.
            </p>
          {:else if !info.musicDirFound}
            <p class="note warn"><Icon name="alert" />Folder not found.</p>
          {:else}
            <p class="note">
              The folder holding your <b>Artist / Album</b> folders. File pickers start here, and links are saved relative to it,
              so you can move it later.
            </p>
          {/if}
          {#if info.container}
            <!-- (In Docker, only the folder DOCKER_MUSIC_DIR mounts can be seen.) -->
            <p class="note">
              {#if info.container.musicHost}
                Playlister runs in Docker here: it sees <code>{info.container.musicHost}</code> (<code>DOCKER_MUSIC_DIR</code> in
                <code>.env</code>), so the music folder is that one or a folder in it. Another folder: change
                <code>DOCKER_MUSIC_DIR</code>, then <code>docker compose up -d</code>.
              {:else}
                Playlister runs in Docker here, which mounts your music at <code>{info.container.musicMount}</code>. To see your
                folders as they are on your computer, pass <code>PLAYLISTER_HOST_MUSIC</code> (the folder <code>DOCKER_MUSIC_DIR</code>
                names), as the <code>compose.yaml</code> that comes with Playlister does.
              {/if}
            </p>
          {/if}
          {#if copies.view}{@render copyInfo(copies.view)}{/if}
        </section>

        <section>
          <h3><Icon name="spotify" />Spotify API <small>optional: search Spotify, auto-link, add what you’re playing</small></h3>
          {#if info.spotifyApi?.configured}
            <p class="note ok">
              <Icon name="check" />Connected (Client ID <code>{info.spotifyApi.clientId}</code>).
              <button type="button" class="linklike" onclick={removeSpotify}>Remove key</button>
            </p>
          {/if}
          <div class="pair">
            <input
              class="input mono"
              bind:value={sp.clientId}
              placeholder={info.spotifyApi?.configured ? 'New Client ID (optional)' : 'Client ID'}
              aria-label="Spotify Client ID"
              autocomplete="off"
              spellcheck="false"
            />
            <input
              class="input mono"
              type="password"
              bind:value={sp.clientSecret}
              placeholder={info.spotifyApi?.configured ? 'Client secret (saved)' : 'Client secret'}
              aria-label="Spotify Client secret"
              autocomplete="new-password"
              spellcheck="false"
            />
          </div>
          {#if info.spotifyApi?.configured}
            <div class="account">
              {#if info.spotifyUser?.connected}
                <p class="note ok">
                  <Icon name="check" />Your Spotify account is connected{info.spotifyUser.name ? ` (${info.spotifyUser.name})` : ''}: Add
                  track offers what you're playing{info.spotifyUser.canStream
                    ? ', and Spotify tracks play in full through it, in any browser, phones too'
                    : ''}.
                  <button type="button" class="linklike" onclick={disconnectSpotifyAccount}>Disconnect account</button>
                </p>
                {#if !info.spotifyUser.canStream}
                  <p class="note warn">
                    <Icon name="alert" />Connected before Playlister could play full tracks through your account.
                    <button type="button" class="linklike" onclick={connectSpotifyAccount}>Connect again</button>
                    (on the computer Playlister runs on) to allow it: Spotify asks for permission to play. Then Spotify tracks play in full in
                    any browser you open Playlister in, phones too (with Spotify Premium).
                  </p>
                {/if}
              {:else}
                <button type="button" class="btn ghost sm" onclick={connectSpotifyAccount}><Icon name="spotify" />Connect your Spotify account</button>
                <p class="note">
                  Lets <b>Add track</b> offer the song you're playing on Spotify (or played last), Home pick up tracks you add to your
                  Spotify playlist named <i>Playlister</i>, and Spotify tracks play in full, in any browser, phones too (with Spotify
                  Premium). Spotify asks you to allow it. Spotify sends you back to <code>http://127.0.0.1:{location.port || '80'}/</code>, which must be a
                  Redirect URI in your Spotify app (it is if you followed the steps below).
                </p>
              {/if}
            </div>
          {/if}
          <details class="howto" open={!info.spotifyApi?.configured}>
            <summary><Icon name="help" />How do I get these?</summary>
            <div class="steps"><SpotifySteps action="Save" /></div>
            <p>
              Only used by <b>Auto-link Spotify</b> to search Spotify’s catalog: it can’t see or change your account. Saved in
              <code>{info.dataDir}/settings.json</code> on this computer, never sent to this page, and included in backups (unless you
              untick that below).
            </p>
          </details>
        </section>

        <section>
          <h3><Icon name="wave" />Playback</h3>
          <p class="note top">
            When a track has more than one source, it plays from the first of these it has (a link that won’t play here is
            skipped). If that one fails, the next is tried. <b>Play from</b> (right-click a track) picks one for a single play.
          </p>
          <ol class="order" aria-label="Sources, in the order they’re tried (drag them, or use the arrows)" bind:this={listEl}>
            {#each shownOrder as src, i (src)}
              {const m = $derived(sourceMeta(src))}
              {const why = $derived(lastHere(src))}
              <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
              <li
                data-src={src}
                class={{ lifted: dragging(src) }}
                style:transform={dragging(src) ? `translateY(${drag.ty}px)` : null}
                animate:flip={{ duration: dragging(src) || !orderMoves ? 0 : 160 }}
                onpointerdown={(e) => dragStart(e, src)}
                onpointermove={dragMove}
                onpointerup={dragEnd}
                onpointercancel={dragCancel}
              >
                <span class="grip" title="Drag to reorder" aria-hidden="true"><Icon name="grip" /></span>
                <span class="pos">{i + 1}</span>
                <span class="src" style:--c={m.color}><Icon name={m.icon} /></span>
                <span class="what">
                  <span class="name"><b>{m.label}</b>{#if why}<span class="last-here" title={why}>Last in this browser</span>{/if}</span>
                  <small>{ORDER_HINT[src]}</small>
                </span>
                <button type="button" class="icon-btn xs" aria-label="Move {m.label} up" title="Earlier" disabled={i === 0} onclick={() => moveSource(i, -1)}>
                  <Icon name="up" />
                </button>
                <button
                  type="button"
                  class="icon-btn xs"
                  aria-label="Move {m.label} down"
                  title="Later"
                  disabled={i === shownOrder.length - 1}
                  onclick={() => moveSource(i, 1)}
                >
                  <Icon name="down" />
                </button>
              </li>
            {/each}
          </ol>
          <p class="note order-foot">
            The same on every device you use Playlister on.
            {#if !usual}<button type="button" class="reset-order" onclick={() => setOrder([...DEFAULT_PLAY_ORDER])}>Back to the usual order</button>{/if}
          </p>
          {#if orderError}<p class="note warn"><Icon name="alert" />{orderError}</p>{/if}

          <h4>Spotify in this browser</h4>
          {#if info.spotifyUser?.canStream}
            <p class={['note', { ok: !spotifySdk.off && spotifySdk.status === 'ready', warn: !spotifySdk.off && spotifySdk.status === 'failed' }]}>
              {#if spotifySdk.off}
                Playing through your Spotify account is off in this browser: Spotify’s embedded player plays Spotify tracks here.
              {:else if spotifySdk.status === 'ready'}
                <Icon name="check" />Full tracks, through your Spotify account: this browser is a Spotify player (“Playlister” among your
                Spotify devices). Playing here stops what plays elsewhere on your account, as Spotify does.
              {:else if spotifySdk.status === 'failed' && spotifySdk.insecure}
                <Icon name="alert" />Only previews here: this page is <code>http://</code>, and browsers only let Spotify’s player play
                full tracks on <code>https://</code> pages (or on the computer Playlister runs on). Open Playlister with
                <code>https://</code> for full tracks: over Tailscale, <code>tailscale serve</code> on that computer gives it an
                <code>https://</code> address (the Docker guide, “From your phone”, says how).
              {:else if spotifySdk.status === 'failed'}
                <Icon name="alert" />Can’t play through your Spotify account here ({spotifySdk.error}): Spotify’s embedded player plays
                Spotify tracks instead. <button type="button" class="linklike" onclick={retrySpotifySdk}>Try again</button>
              {:else}
                Getting Spotify’s player ready…
              {/if}
            </p>
            <label class="check">
              <input type="checkbox" checked={!spotifySdk.off} onchange={(e) => setSdkOff(!e.currentTarget.checked)} />
              Play Spotify through my account in this browser (full tracks)
            </label>
          {/if}
          {#if !sdkUsable()}
          <p class={['note', { ok: spotifyPlayback.at && !spotifyPlayback.previews }]}>
            {#if !spotifyPlayback.at}
              Not known yet: Spotify's player plays full tracks only if you're logged in to Spotify (with Premium) in this browser,
              short previews (30 seconds or less) otherwise. Playlister notices which when a Spotify track plays.
            {:else if spotifyPlayback.previews}
              <Icon name="alert" />Spotify only plays short previews here{spotifyPlayback.manual ? ' (set by hand)' : ''}, so in this
              browser it goes last, whatever the order above, and tracks that only have Spotify get YouTube links when you open their
              playlist.
              For full tracks, log in to Spotify in this browser with a Premium account, then play a track from Spotify (⋯ → Play from).
            {:else}
              <Icon name="check" />Spotify plays full tracks here{spotifyPlayback.manual ? ' (set by hand)' : ''}, so it keeps its place in
              the order above.
            {/if}
          </p>
          <label class="check">
            <input
              type="checkbox"
              checked={spotifyPlayback.previews}
              onchange={(e) => setSpotifyPreviews(e.currentTarget.checked, { manual: true })}
            />
            Spotify only plays previews here: play other sources first
          </label>
          {/if}
          <h4>Backup YouTube links</h4>
          <label class="check two">
            <input type="checkbox" checked={info.backupLinks === true} disabled={backupBusy} onchange={(e) => setBackups(e.currentTarget.checked)} />
            <span>
              Find a YouTube backup for tracks that play from one source only
              <small
                >A Spotify-only track, or one only a file plays, gets the same song on YouTube too, so it still plays if that source
                stops. Slowly, in the background (one every half hour), those with nothing to play first, then the ones you play most.
                Only a clear match that plays here is added; unsure ones wait for ⋯ → Auto-link YouTube…</small
              >
            </span>
          </label>
          {#if backups && (backups.on || backups.added)}
            <p class="note backup-note">
              {#if backups.added}<b>{fmtCount(backups.added)}</b> added so far{:else}None added yet{/if}{#if backups.unsure + backups.none}, {fmtCount(
                  backups.unsure + backups.none,
                )} with no clear match ({fmtCount(backups.unsure)} to review){/if}.
              {#if backups.on && backups.left}
                {fmtCount(backups.left)} {backups.left === 1 ? 'track' : 'tracks'} to go: about {fmtCount(days(backups.left, backups.perDay))}
                {days(backups.left, backups.perDay) === 1 ? 'day' : 'days'}.
              {:else if backups.on}
                Every track that could use one has been looked at.
              {/if}
              {#if backups.added}<button type="button" class="linklike" onclick={removeBackups}>Remove the ones it added…</button>{/if}
            </p>
          {/if}

          <h4>Player windows in this browser</h4>
          <label class="check two">
            <input type="checkbox" checked={playerWindows.hideByDefault} onchange={(e) => player.setHidePlayers(e.currentTarget.checked)} />
            <span>
              Hide YouTube’s and SoundCloud’s players by default
              <small
                >They still play, and the player button in the player bar shows one. Off, they show bottom right, as YouTube asks of
                sites that embed its player.</small
              >
            </span>
          </label>
        </section>

        {#if info.initialized}
          <section>
            <h3><Icon name="library" />Library</h3>
            <p class="note">
              {#if lib?.restoredAt}
                Restored from a backup on {when(lib.restoredAt)}.
              {:else if lib?.source === 'spotify'}
                Set up from your Spotify export ({lib.files?.join(', ')}) on {when(lib.at)}.
              {:else if lib?.source === 'empty'}
                Started from scratch on {when(lib.at)}.
              {/if}
              <b>{fmtCount(store.lists.length)}</b> playlists, <b>{fmtCount(store.tracks.length)}</b> tracks:
              <b>{fmtCount(counts.local)}</b> with a local file, <b>{fmtCount(counts.youtube)}</b> with a YouTube link{#if counts.soundcloud},
                <b>{fmtCount(counts.soundcloud)}</b> with a SoundCloud link{/if}{#if counts.blocked}, <b
                  >{fmtCount(counts.blocked)}</b
                > Spotify won’t play{/if}; <b>{fmtCount(counts.lengths)}</b> with a known length{#if store.fill?.status === 'running'}
                (filling in the rest in the background: {fmtCount(store.fill.done)} of {fmtCount(store.fill.total)} looked up){:else if store.fill?.status === 'waiting'}
                (filling in the rest resumes in a few minutes: Spotify asked to slow down){/if}. Saved in
              <code>{info.dataDir}/</code>.
            </p>
            <div class="buttons lib">
              <button
                type="button"
                class="btn ghost sm"
                onclick={() => {
                  close();
                  importSpotifyExport();
                }}
              >
                <Icon name="spotify" />Import a newer Spotify export…
              </button>
            </div>
            <p class="note">
              Adds playlists and tracks that are new in a fresh export; nothing in Playlister is removed. Tracks you removed from a
              playlist (and playlists you deleted) are only brought back if you say so.
            </p>
          </section>

          <section>
            <h3><Icon name="download" />Backups</h3>
            <div class="buttons">
              <button type="button" class="btn ghost sm" onclick={() => downloadBackup({ includeSecrets: withKey })}>
                <Icon name="download" />Download backup
              </button>
              <label class="btn ghost sm">
                <Icon name="upload" />Restore from backup…
                <input type="file" accept=".zip,application/zip" hidden onchange={onRestore} />
              </label>
            </div>
            {#if credentials.length}
              <label class="check">
                <input type="checkbox" bind:checked={withKey} />
                Include credentials: {credentials.join(', ')} <small>(untick before sharing a backup with someone)</small>
              </label>
            {/if}
            <p class="note">
              A backup is a .zip of everything you’ve set up: playlists, folders, tracks and their links, your play history (Stats), the
              inbox, every setting (music folder, play order, copies, and your credentials if ticked), unreviewed auto-link matches,
              the music-folder scan, and this browser’s layout and preferences. Restoring it, even on a fresh install, puts all of that
              back as it was (what’s here now is saved to <code>{info.dataDir}/backups/</code> first). Not in it: your music files and
              their copies (made again), and the server’s own setup (<code>.env</code>).
            </p>
          </section>

          <section>
            <h3><Icon name="upload" />Move playlists to another service</h3>
            <div class="buttons">
              <button type="button" class="btn ghost sm" onclick={() => exportTuneMyMusic({ all: true })}>
                <Icon name="download" />Export for TuneMyMusic
              </button>
            </div>
            <p class="note">
              Saves all your playlists in one CSV that
              <a href="https://www.tunemymusic.com/" target="_blank" rel="noopener noreferrer">TuneMyMusic</a> can read: there, choose
              <b>Upload file</b> as the source, pick the file, select the playlists, and send them to Spotify, Apple Music, YouTube Music,
              Tidal, Deezer and more. Songs are matched by title, artist and album. One playlist or folder: its ⋯ menu →
              <b>Export for TuneMyMusic</b>.
            </p>
          </section>

          <section>
            <h3><Icon name="share" />Sharing playlists <small>{info.sharing?.storage ? 'set up' : 'optional'}</small></h3>
            <ShareSettings />
          </section>

          <section>
            <h3><Icon name="lock" />Password <small>{auth.required ? 'on' : 'off'}</small></h3>
            {#if auth.fromEnv}
              <p class="note top">Set by <code>PLAYLISTER_PASSWORD</code> where Playlister runs: change it there. Everyone signs in with it.</p>
              <div class="buttons"><button type="button" class="btn ghost sm" onclick={signOut}>Sign out</button></div>
            {:else if auth.required}
              <p class="note top">Everyone signs in with it, on this computer too. Changing it signs every other device out.</p>
              <div class="pair">
                <input class="input" type="password" placeholder="Current password" autocomplete="current-password" bind:value={pw.current} aria-label="Current password" />
                <input class="input" type="password" placeholder="New password (8+ characters)" autocomplete="new-password" bind:value={pw.next} aria-label="New password" />
              </div>
              <div class="buttons">
                <button type="button" class="btn ghost sm" disabled={pw.busy || !pw.current || !pw.next} onclick={() => savePassword(pw.next)}>Change password</button>
                <button type="button" class="btn ghost sm danger-text" disabled={pw.busy || !pw.current || (!auth.local && !auth.open)} title={!auth.local && !auth.open ? 'Remove it on the computer Playlister runs on' : ''} onclick={() => savePassword('')}>Remove it</button>
                <span class="grow"></span>
                <button type="button" class="btn ghost sm" onclick={signOut}>Sign out</button>
              </div>
            {:else}
              <p class="note top">
                Off: only this computer can open Playlister{auth.open ? ' (and, with PLAYLISTER_OPEN=1, every device on your network)' : ''}. Set one to open
                it from your phone or another computer (Playlister on a server, or in a container): everyone then signs in with it.
              </p>
              <div class="line">
                <input class="input" type="password" placeholder="New password (8+ characters)" autocomplete="new-password" bind:value={pw.next} aria-label="New password" />
                <button type="button" class="btn ghost sm" disabled={pw.busy || !pw.next} onclick={() => savePassword(pw.next)}>Set password</button>
              </div>
            {/if}
            {#if pw.error}<p class="error" role="alert"><Icon name="alert" />{pw.error}</p>{/if}
          </section>

          <section>
            <h3><Icon name="reset" />Start over</h3>
            <div class="buttons">
              <button type="button" class="btn ghost sm danger-text" onclick={startOver}>Start over…</button>
            </div>
            <p class="note">Erase this library and set it up again from a new Spotify export, or from nothing.</p>
          </section>
        {/if}

        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        <button type="button" class="keys" onclick={() => (close(), (ui.shortcuts = true))}>Keyboard shortcuts <kbd>?</kbd></button>
        <span class="grow"></span>
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button type="submit" class="btn primary" disabled={saving}>Save</button>
      </footer>
    </form>
  {/if}
</dialog>

{#snippet copyInfo(v)}
  <div class="copies">
    {#if v.remote}
      <p class="note">
        <Icon name="wave" />It's on a <b>network share</b> ({v.fs}{v.source ? `, ${v.source}` : ''}), which is slow to read
        from.
        {#if v.mode !== 'off'}
          So Playlister keeps a copy of every file your tracks use on this computer (in <code>{v.folder}/</code>) and plays
          that: it starts instantly, seeks instantly, and plays even when the share isn't there. What you play and look at
          is copied first.
        {:else}
          Copies on this computer are off, so tracks play from the share.
        {/if}
      </p>
    {/if}
    {#if v.mode !== 'off' && v.files && (v.remote || v.mode === 'always')}
      <div class="progress"><i style:width="{Math.round((v.bytes ? v.bytesCopied / v.bytes : v.copied / v.files) * 100)}%"></i></div>
      <p class={['note', { ok: v.status === 'done', warn: v.status === 'full' || v.error }]}>
        {#if v.status === 'done'}
          <Icon name="check" />All {fmtCount(v.files)} files are on this computer ({gb(v.bytes)}).
        {:else}
          {fmtCount(v.copied)} of {fmtCount(v.files)} files copied{v.sizesKnown ? ` (${gb(v.bytesCopied)} of ${gb(v.bytes)})` : ''}{v.status === 'copying' && v.speed
            ? ` · ${gb(v.speed)}/s${v.eta ? ` · about ${fmtLeft(v.eta)} left` : ''}`
            : ''}.
          {#if v.status === 'waiting'}Copying waits while you play from the share.{/if}
          {#if v.status === 'paused'}Paused.{/if}
          {#if v.status === 'full'}<Icon name="alert" />Stopped: not enough room left on this computer{v.free != null ? ` (${gb(v.free)} free)` : ''}.{/if}
          {#if v.error}<br />{v.error}{/if}
        {/if}
      </p>
    {/if}
    {#if v.spares}
    <p class="note">
      {fmtCount(v.spares)} {v.spares === 1 ? 'copy' : 'copies'} ({gb(v.sparesBytes)}) kept from before you started over, not linked to a track
      yet: auto-linking local files uses them first.
      <button type="button" class="linklike" onclick={() => copies.set({ removeSpares: true })}>Remove them</button>
    </p>
  {/if}
  <div class="copy-tools">
      <label class="mode">
        Copies on this computer
        <select class="input" value={v.mode} onchange={(e) => copies.set({ mode: e.currentTarget.value })}>
          <option value="auto">For a network folder{v.remote ? ' (this one is)' : ' (this one isn’t)'}</option>
          <option value="always">Always</option>
          <option value="off">Off</option>
        </select>
      </label>
      {#if v.mode !== 'off' && v.files && v.status !== 'done' && (v.remote || v.mode === 'always')}
        <button type="button" class="btn ghost sm" onclick={() => copies.set({ paused: v.status !== 'paused' })}>
          {v.status === 'paused' ? 'Resume' : 'Pause'}
        </button>
        <button type="button" class="btn ghost sm" title="The file being copied now, and the ones up next" onclick={() => (close(), (ui.copies = true))}
          >What’s copying…</button
        >
      {/if}
      {#if v.copied}
        <button
          type="button"
          class="btn ghost sm"
          title="Deletes the copies (the files on the share stay); they're made again while copies are on"
          onclick={() => copies.set({ remove: true })}>Remove copies ({gb(v.bytesCopied)})</button
        >
      {/if}
    </div>
  </div>
{/snippet}

<style>
  .settings {
    width: min(580px, calc(100vw - 24px));
  }
  form {
    display: flex;
    flex-direction: column;
    max-height: calc(var(--room) - 34px);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 20px 16px 4px 24px;
  }
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .body {
    overflow-y: auto;
    padding: 0 24px 12px;
  }
  section {
    padding: 18px 0;
  }
  section + section {
    border-top: 1px solid var(--border);
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-size: 13.5px;
    font-weight: 600;
  }
  h3 :global(svg) {
    color: var(--text-2);
    font-size: 15px;
  }
  .line,
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .line .input {
    flex: 1;
    min-width: 0;
  }
  .pair + .buttons {
    margin-top: 10px;
  }
  .side {
    flex: none;
    width: 92px;
    height: 40px;
  }
  label.btn {
    cursor: pointer;
  }
  .mono {
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 12.5px;
  }
  .note.top {
    margin: 0 0 10px;
  }
  .note {
    margin: 10px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .note b {
    color: var(--text-2);
    font-weight: 600;
  }
  .note :global(svg) {
    display: inline-block;
    margin: 0 5px -2px 0;
  }
  .note a {
    color: var(--accent-2);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .note.warn {
    color: var(--warn);
  }
  .copies {
    display: grid;
    gap: 8px;
    margin-top: 10px;
  }
  .copies .note {
    margin: 0;
  }
  .progress {
    height: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: var(--hover-strong);
  }
  .progress i {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.4s;
  }
  .copy-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .mode {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text-2);
    font-size: 12.5px;
    white-space: nowrap;
  }
  .mode select {
    width: auto;
    height: 30px;
    padding: 0 8px;
    font-size: 12.5px;
  }
  .note.ok {
    color: #7fe0a6;
  }
  h3 {
    flex-wrap: wrap;
    row-gap: 2px;
  }
  h3 small {
    color: var(--text-3);
    font-size: 12px;
    font-weight: 500;
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin-top: 10px;
  }
  .linklike {
    margin-left: 6px;
    color: var(--danger);
    font-size: 12.5px;
  }
  .linklike:hover {
    text-decoration: underline;
  }
  .account {
    margin-top: 12px;
  }
  .account .note {
    margin-top: 8px;
  }
  .buttons.lib {
    margin-top: 12px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
    color: var(--text-2);
    font-size: 13px;
    cursor: pointer;
  }
  .check input {
    accent-color: var(--accent);
  }
  .check small {
    color: var(--text-3);
    font-size: 12px;
  }
  /* (A setting with a line under it explaining it.) */
  .check.two {
    align-items: flex-start;
  }
  .check.two input {
    margin-top: 3px;
  }
  .check.two small {
    display: block;
    margin-top: 2px;
    line-height: 1.45;
  }
  .steps {
    margin: 10px 0 0;
  }
  .howto {
    margin-top: 10px;
    color: var(--text-2);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .howto summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--accent-2);
    font-weight: 600;
    cursor: pointer;
    list-style: none;
  }
  .howto summary::-webkit-details-marker {
    display: none;
  }
  .howto b {
    color: var(--text);
    font-weight: 600;
  }
  .howto p {
    margin: 8px 0 0;
    color: var(--text-3);
  }
  @media (max-width: 560px) {
    .pair {
      grid-template-columns: 1fr;
    }
    /* (Its label above it: a narrow window has no room beside it.) */
    .mode {
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
      width: 100%;
    }
    .mode select {
      width: 100%;
      height: 36px;
    }
    h3 small {
      flex-basis: 100%;
      padding-left: 23px;
    }
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 4px 0 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(255 93 108 / 0.1);
    color: #ff9aa4;
    font-size: 13px;
  }
  footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 16px 24px 20px;
    border-top: 1px solid var(--border);
  }
  .grow {
    flex: 1;
  }
  /* Playback: the order sources are tried in */
  .order {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .order li {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 8px 8px 8px 6px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--panel-2);
    cursor: grab;
    user-select: none;
    transition:
      transform 0.16s ease,
      box-shadow 0.16s,
      border-color 0.16s;
  }
  /* The one being dragged: lifted, following the pointer. */
  .order li.lifted {
    z-index: 1;
    border-color: var(--accent);
    box-shadow: 0 14px 30px -10px rgb(0 0 0 / 0.7);
    cursor: grabbing;
    transition: none;
  }
  .grip {
    flex: none;
    display: grid;
    place-items: center;
    width: 18px;
    height: 28px;
    margin-right: -4px;
    color: var(--text-3);
    font-size: 15px;
    touch-action: none; /* (touch: dragging here moves the row, not the list) */
  }
  .order li:hover .grip {
    color: var(--text-2);
  }
  .pos {
    flex: none;
    width: 14px;
    color: var(--text-3);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .src {
    flex: none;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--c) 16%, transparent);
    color: var(--c);
    font-size: 15px;
  }
  .order .what {
    display: grid;
    flex: 1;
    min-width: 0;
  }
  .order .name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 8px;
  }
  .order .what b {
    font-size: 13.5px;
    font-weight: 600;
  }
  .order .what small {
    color: var(--text-3);
    font-size: 12px;
    line-height: 1.4;
  }
  .reset-order {
    color: var(--accent-2);
    font-size: 12.5px;
  }
  .reset-order:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .last-here {
    flex: none;
    padding: 2px 8px;
    border-radius: 99px;
    background: color-mix(in srgb, var(--warn) 16%, transparent);
    color: var(--warn);
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    cursor: help;
  }
  .order-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 12px;
  }
  h4 {
    margin: 18px 0 0;
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 600;
  }
  .keys {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .keys:hover {
    color: var(--text);
  }
  .keys kbd {
    padding: 0 6px;
    border-radius: 5px;
    background: var(--panel-2);
    box-shadow: inset 0 0 0 1px var(--border-2);
    color: var(--text-2);
    font-family: inherit;
    font-size: 11.5px;
  }

  @media (max-width: 560px) {
    .body {
      padding: 0 16px 12px;
    }
    .side {
      width: auto;
      padding: 0 10px;
    }
    /* Phones: the whole screen above the player, not a card floating in it. */
    .settings {
      width: 100vw;
      max-width: none;
      height: var(--room);
      max-height: var(--room);
      margin: 0;
      border: 0;
      border-radius: 0;
    }
    form {
      height: 100%;
      max-height: var(--room);
    }
  }
  /* (No keyboard to have shortcuts on.) */
  @media (hover: none) and (pointer: coarse) {
    .keys {
      display: none;
    }
  }
</style>
