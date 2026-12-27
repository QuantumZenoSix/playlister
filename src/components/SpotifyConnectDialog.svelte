<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import SpotifySteps from './SpotifySteps.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { toast } from '../lib/toast.svelte.js';
  import { connectSpotifyAccount } from '../lib/actions.js';

  /**
   * Setting up Spotify, in two steps, each only when it's needed:
   *   key      your Spotify API key (search, auto-link), with the steps to get one;
   *   account  your Spotify account (adding what you're playing), via Spotify's sign-in page.
   * ui.spotifyConnect = { need: 'key' | 'account', then? }: `then` runs once what was needed is there.
   */
  let dialog = $state();
  let step = $state('key');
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
      step = store.info.spotifyApi?.configured ? 'account' : 'key';
      if (!dialog.open) dialog.showModal();
      if (step === 'key') idInput?.focus();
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
      toast('Spotify accepted the key');
      const { need, then } = ui.spotifyConnect ?? {};
      if (need === 'key' && then) {
        close();
        then();
      } else step = 'account'; // the next (optional) step: your account
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }

  async function connectAccount() {
    saving = true;
    error = '';
    try {
      await connectSpotifyAccount(); // off to Spotify's sign-in page; it sends you back here
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="connect" aria-label="Set up Spotify" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.spotifyConnect}
    {#if step === 'key'}
      <form onsubmit={submit} novalidate>
        <header>
          <span class="logo"><Icon name="spotify" /></span>
          <div>
            <h2>Set up Spotify <small>optional</small></h2>
            <p>
              A Spotify API key (a <b>Client ID</b> and <b>Client secret</b> from your own Spotify app: free, but it needs a Spotify
              Premium account) lets Playlister:
            </p>
            <ul class="perks">
              <li><b>Search Spotify</b> without leaving the page: find a track’s Spotify version, or add tracks</li>
              <li><b>Auto-link Spotify</b> for a whole playlist or your library at once (you review the matches)</li>
              <li><b>Add what you’re playing</b> on Spotify to a playlist in one click (after connecting your account, next)</li>
            </ul>
            <p class="small">Getting one takes a couple of minutes, once. Everything else works without it.</p>
          </div>
          <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
        </header>

        <div class="body">
          <SpotifySteps action="Save key" />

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
            <Icon name="lock" />The key only lets Playlister search Spotify’s catalog: it can’t see or change your account or playlists.
            It’s saved on this computer (<code>{store.info.dataDir}/settings.json</code>), never sent to this page, and can be changed or
            removed in Settings.
          </p>
          {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
        </div>

        <footer>
          <a class="btn ghost" href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">
            <Icon name="external" />Open the dashboard
          </a>
          <span class="grow"></span>
          <button type="button" class="btn ghost" onclick={close}>Not now</button>
          <button type="submit" class="btn primary" disabled={saving}>{saving ? 'Checking…' : 'Save key'}</button>
        </footer>
      </form>
    {:else}
      <div class="form">
        <header>
          <span class="logo"><Icon name="spotify" /></span>
          <div>
            <h2>Connect your Spotify account <small>optional</small></h2>
            <p>
              So <b>Add track</b> can offer the song you’re playing on Spotify (or played last), to add it to the playlist you’re looking at
              in one click, and so tracks you add to your Spotify playlist named <b>Playlister</b> show up on Home, to put into your
              playlists.
            </p>
          </div>
          <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
        </header>

        <div class="body">
          <ol class="how">
            <li>
              <b>Connect my account</b> takes you to Spotify’s own page, which asks you to allow Playlister to see what you’re playing,
              what you played recently, and your playlists, and to change them: it reads the one named Playlister, and reads and
              changes only the ones you choose to sync (Spotify Sync, if you turn it on). Nothing else.
            </li>
            <li>Spotify then sends you back here, connected.</li>
          </ol>
          <p class="fine">
            <Icon name="alert" />Spotify sends you back to <code>http://127.0.0.1:{location.port || '80'}/</code>: it must be listed under
            <b>Redirect URIs</b> in your Spotify app’s settings (it is if you followed the steps). While your app is in development mode,
            Spotify only lets accounts listed under its <b>User Management</b> sign in; add yours there if it says you can’t.
          </p>
          {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}
        </div>

        <footer>
          <span class="grow"></span>
          <button type="button" class="btn ghost" onclick={close}>Not now</button>
          <button type="button" class="btn primary" disabled={saving} onclick={connectAccount}>
            {saving ? 'Opening Spotify…' : 'Connect my account'}
          </button>
        </footer>
      </div>
    {/if}
  {/if}
</dialog>

<style>
  .connect {
    width: min(600px, calc(100vw - 24px));
  }
  form,
  .form {
    display: flex;
    flex-direction: column;
    max-height: calc(var(--room) - 34px);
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
  h2 small {
    margin-left: 6px;
    color: var(--text-3);
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0;
  }
  .perks,
  .how {
    margin: 8px 0;
    padding-left: 18px;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.55;
  }
  .perks b,
  .how b {
    color: var(--text);
    font-weight: 600;
  }
  .small {
    color: var(--text-3) !important;
    font-size: 12.5px !important;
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
