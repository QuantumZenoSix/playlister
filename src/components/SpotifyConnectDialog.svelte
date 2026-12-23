<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import SpotifySteps from './SpotifySteps.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { toast } from '../lib/toast.svelte.js';

  /**
   * Asks for a Spotify API key the first time it's needed (Spotify auto-link), with the steps to get
   * one, then carries on with what was asked for (ui.spotifyConnect.then).
   */
  let dialog = $state();
  let idInput = $state();
  let clientId = $state('');
  let clientSecret = $state('');
  let error = $state('');
  let saving = $state(false);

  $effect(() => {
    if (!ui.spotifyConnect) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => {
      clientId = '';
      clientSecret = '';
      error = '';
      saving = false;
      if (!dialog.open) dialog.showModal();
      idInput?.focus();
    });
  });

  const close = () => (ui.spotifyConnect = null);

  async function submit(e) {
    e.preventDefault();
    if (!clientId.trim() || !clientSecret.trim()) {
      error = 'Paste both the Client ID and the Client secret.';
      (clientId.trim() ? null : idInput)?.focus();
      return;
    }
    saving = true;
    error = '';
    try {
      await store.saveSettings({ spotifyApi: { clientId: clientId.trim(), clientSecret: clientSecret.trim() } });
      const then = ui.spotifyConnect?.then;
      close();
      toast('Connected: Spotify accepted the key');
      then?.();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="connect" aria-label="Connect Spotify" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.spotifyConnect}
    <form onsubmit={submit} novalidate>
      <header>
        <span class="logo"><Icon name="spotify" /></span>
        <div>
          <h2>Connect Spotify</h2>
          <p>
            To search Spotify’s catalog, Playlister needs a free Spotify API key: a <b>Client ID</b> and <b>Client secret</b>. Getting one
            takes a couple of minutes, and you only do it once.
          </p>
        </div>
        <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="body">
        <SpotifySteps action="Connect" />

        <div class="pair">
          <label>
            <span>Client ID</span>
            <input
              class="input mono"
              bind:this={idInput}
              bind:value={clientId}
              placeholder="e.g. 3f9c2a…"
              aria-label="Spotify Client ID"
              autocomplete="off"
              spellcheck="false"
            />
          </label>
          <label>
            <span>Client secret</span>
            <input
              class="input mono"
              type="password"
              bind:value={clientSecret}
              placeholder="Press “View client secret”"
              aria-label="Spotify Client secret"
              autocomplete="new-password"
              spellcheck="false"
            />
          </label>
        </div>

        <p class="fine">
          <Icon name="lock" />The key is only used to search Spotify’s catalog: it can’t see or change your account or playlists. It’s saved
          on this computer (<code>{store.info.dataDir}/settings.json</code>), never sent to this page, and can be changed or removed in
          Settings.
        </p>
        {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
      </div>

      <footer>
        <a class="btn ghost" href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">
          <Icon name="external" />Open the dashboard
        </a>
        <span class="grow"></span>
        <button type="button" class="btn ghost" onclick={close}>Not now</button>
        <button type="submit" class="btn primary" disabled={saving}>{saving ? 'Checking…' : 'Connect'}</button>
      </footer>
    </form>
  {/if}
</dialog>

<style>
  .connect {
    width: min(600px, calc(100vw - 24px));
  }
  form {
    display: flex;
    flex-direction: column;
    max-height: calc(100dvh - 34px);
  }
  header {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 22px 16px 6px 24px;
  }
  header > div {
    flex: 1;
  }
  .logo {
    display: grid;
    flex: none;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: 12px;
    background: color-mix(in srgb, #1ed760 15%, transparent);
    color: #1ed760;
    font-size: 22px;
  }
  h2 {
    margin: 2px 0 6px;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  header p {
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  header b {
    color: var(--text);
    font-weight: 600;
  }
  .body {
    overflow-y: auto;
    padding: 14px 24px 6px;
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-top: 18px;
  }
  .pair label {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .pair span {
    color: var(--text-2);
    font-size: 12px;
    font-weight: 600;
  }
  .mono {
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 12.5px;
  }
  .fine {
    margin: 14px 0 0;
    color: var(--text-3);
    font-size: 12px;
    line-height: 1.6;
  }
  .fine :global(svg) {
    display: inline-block;
    margin: 0 6px -2px 0;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 12px 0 0;
    color: var(--danger);
    font-size: 13px;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 16px 24px 20px;
    border-top: 1px solid var(--border);
  }
  .grow {
    flex: 1;
  }
  @media (max-width: 560px) {
    .pair {
      grid-template-columns: 1fr;
    }
    footer > a {
      display: none;
    }
  }
</style>
