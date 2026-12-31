<script>
  import Icon from './Icon.svelte';
  import { api } from '../lib/api.js';
  import { store } from '../lib/store.svelte.js';
  import { ui } from '../lib/ui.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { fmtAgo, fmtCount, playlistHref } from '../lib/util.js';

  /**
   * Home: what Spotify Sync (server/spotifysync.js) has to say. Paused (and why); playlists being
   * brought in; changes waiting for your OK (a lot removed on one side); your new Spotify playlists
   * (not syncing them all, or one here has that name); ones here whose name Spotify has already; playlists deleted on Spotify (moved to "Deleted in Spotify", deleted here
   * too, or kept, as chosen; several at once, set to delete, moved instead and waiting for your OK).
   */
  const sync = $derived(store.info.spotifySync ?? null);
  const held = $derived(
    Object.entries(sync?.playlists ?? {})
      .filter(([, x]) => x.held)
      .map(([id, x]) => ({ id, ...x.held, name: store.listById.get(id)?.name ?? '' })),
  );
  const offers = $derived(sync?.offers ?? []);
  const clashes = $derived(sync?.clashes ?? []); // (made here, and Spotify has another of that name)
  const gone = $derived(sync?.gone ?? []);
  // (Grouped: what happened to them here.)
  const goneHeld = $derived(gone.filter((g) => g.held));
  const goneBy = $derived(
    ['deleted', 'moved', 'kept'].map((action) => ({ action, list: gone.filter((g) => !g.held && g.action === action) })).filter((x) => x.list.length),
  );
  const names = (list) => {
    const shown = list.slice(0, 5).map((g) => `“${g.name}”`);
    return list.length > 5 ? `${shown.join(', ')} and ${fmtCount(list.length - 5)} more` : shown.join(list.length === 2 ? ' and ' : ', ');
  };
  const job = $derived(sync?.job?.status === 'running' ? sync.job : null);
  const any = $derived(Boolean(sync && (sync.paused || job || held.length || offers.length || clashes.length || gone.length)));
  const ids = (list) => list.map((g) => g.id);
  let busy = $state('');

  async function act(path, body, done) {
    busy = path + JSON.stringify(body);
    try {
      await api(path, { method: 'POST', body });
      await store.refresh();
      if (done) toast(done);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      busy = '';
    }
  }
  const tryNow = () => act('/sync/now', {}, null);
</script>

{#if any}
  <section class="block" aria-labelledby="sync-h">
    <div class="block-head">
      <h2 id="sync-h">Spotify Sync</h2>
      <button type="button" class="more" onclick={() => (ui.settings = { section: 'sync' })}>Settings <Icon name="chevron" /></button>
    </div>

    {#if sync.paused}
      <div class="note warn">
        <Icon name="alert" />
        <p><b>Paused</b> since {fmtAgo(sync.paused.since)}: {sync.paused.message}. Nothing changes on either side meanwhile; it tries again by itself.</p>
        <span class="acts">
          <button type="button" class="btn ghost sm" disabled={Boolean(busy)} onclick={tryNow}>Try now</button>
          {#if sync.paused.kind === 'account'}
            <button type="button" class="btn ghost sm" onclick={() => (ui.syncSetup = { mode: 'enable' })}>Sync with this account instead…</button>
          {/if}
        </span>
      </div>
    {/if}

    {#if job}
      <div class="note">
        <Icon name="spotify" />
        <p>Bringing your playlists in from Spotify: <b>{fmtCount(job.done)} of {fmtCount(job.total)}</b>{job.current ? ` · ${job.current}` : ''}…</p>
      </div>
    {/if}

    {#each held as h (h.id)}
      <div class="note warn">
        <Icon name="alert" />
        <p>
          <b><a href={playlistHref(h.id)}>{h.name}</a></b>: syncing would remove {[
            h.removedLocal && `${fmtCount(h.removedLocal)} tracks here (removed on Spotify)`,
            h.removedRemote && `${fmtCount(h.removedRemote)} on Spotify (removed here)`,
          ]
            .filter(Boolean)
            .join(' and ')}. That’s a lot at once, so it waits for you.
        </p>
        <span class="acts">
          <button type="button" class="btn ghost sm danger-text" disabled={Boolean(busy)} onclick={() => act('/sync/decide', { playlistId: h.id, action: 'apply' }, 'Removed, on both sides')}>Remove them</button>
          <button type="button" class="btn ghost sm" disabled={Boolean(busy)} onclick={() => act('/sync/decide', { playlistId: h.id, action: 'keep' }, 'Kept: each side gets the other’s tracks')}>Keep everything</button>
        </span>
      </div>
    {/each}

    {#each offers as o (o.id)}
      <div class="note">
        <Icon name="plus" />
        <p>
          New on Spotify: <b>{o.name}</b> ({fmtCount(o.total ?? 0)} tracks){#if o.same === 'unsynced'}. You have one of that name here that isn’t
            synced: syncing joins the two (nothing is removed){:else if o.same === 'synced'}. You have a synced playlist of that name already:
            syncing this one too makes a second here{/if}
        </p>
        <span class="acts">
          <button type="button" class="btn ghost sm" disabled={Boolean(busy)} onclick={() => act('/sync/add', { spotifyIds: [o.id] }, `Syncing “${o.name}”`)}>Sync it</button>
          <button type="button" class="btn ghost sm" disabled={Boolean(busy)} onclick={() => act('/sync/dismiss', { spotifyId: o.id })}>Not now</button>
        </span>
      </div>
    {/each}

    {#each clashes as c (c.id)}
      <div class="note warn">
        <Icon name="alert" />
        <p>
          <b><a href={playlistHref(c.id)}>{c.name}</a></b> isn’t synced: Spotify already has a playlist of that name{c.taken
            ? ', synced with another one here. Rename this one to sync it.'
            : '. Join the two (each gets the other’s tracks, nothing is removed), or rename this one to sync it on its own.'}
        </p>
        <span class="acts">
          {#if !c.taken}
            <button type="button" class="btn ghost sm" disabled={Boolean(busy)} onclick={() => act('/sync/push', { playlistId: c.id }, `“${c.name}” is synced`)}>Join them</button>
          {/if}
          <button type="button" class="btn ghost sm" disabled={Boolean(busy)} onclick={() => act('/sync/dismiss', { clash: c.id })}>Don’t sync it</button>
        </span>
      </div>
    {/each}

    {#if goneHeld.length}
      <div class="note warn">
        <Icon name="alert" />
        <p>
          <b>{fmtCount(goneHeld.length)} synced playlists</b> were deleted on Spotify at once: {names(goneHeld)}. That’s a lot at once, so
          rather than delete them here, it moved them to <b>Deleted in Spotify</b>. They aren’t synced any more.
        </p>
        <span class="acts">
          <button type="button" class="btn ghost sm danger-text" disabled={Boolean(busy)} onclick={() => act('/sync/dismiss', { gone: ids(goneHeld), remove: true }, 'Deleted here too')}>Delete them here too</button>
          <button type="button" class="btn ghost sm" disabled={Boolean(busy)} onclick={() => act('/sync/dismiss', { gone: ids(goneHeld) }, 'Kept, in “Deleted in Spotify”')}>Keep them</button>
        </span>
      </div>
    {/if}

    {#each goneBy as g (g.action)}
      <div class="note">
        <Icon name="trash" />
        <p>
          Deleted on Spotify:
          {#if g.action === 'deleted'}
            {names(g.list)}, so deleted here too.
          {:else if g.action === 'moved'}
            {names(g.list)}, so moved to <b>Deleted in Spotify</b> here, to look over (not synced any more).
          {:else}
            {names(g.list)}. Kept here as {g.list.length === 1 ? 'it is' : 'they are'}, and not synced any more.
          {/if}
        </p>
        <button type="button" class="btn ghost sm" disabled={Boolean(busy)} onclick={() => act('/sync/dismiss', { gone: ids(g.list) })}>OK</button>
      </div>
    {/each}
  </section>
{/if}

<style>
  .block {
    display: grid;
    gap: 10px;
  }
  .block-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px 16px;
  }
  /* (As Home's other headings: no icon, and its link as theirs, "More stats ›".) */
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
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
  .note {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 12px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--panel);
  }
  .note > :global(svg) {
    flex: none;
    color: var(--text-3);
  }
  .note p {
    flex: 1;
    min-width: 220px;
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .note b {
    color: var(--text);
    font-weight: 600;
  }
  .note a:hover {
    text-decoration: underline;
  }
  .note.warn {
    border-color: color-mix(in srgb, var(--warn) 30%, transparent);
    background: color-mix(in srgb, var(--warn) 6%, var(--panel));
  }
  .note.warn > :global(svg) {
    color: var(--warn);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  @media (max-width: 520px) {
    .note :global(.btn) {
      min-height: 40px; /* (as Home's own: a finger's reach) */
    }
  }
</style>
