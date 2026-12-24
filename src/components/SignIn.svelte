<script>
  import Icon from './Icon.svelte';
  import { signIn } from '../lib/auth.svelte.js';

  /** Shown instead of the app when Playlister has a password and you're not signed in. */
  let password = $state('');
  let busy = $state(false);
  let error = $state('');
  let input = $state();

  async function submit(e) {
    e.preventDefault();
    if (!password) return input?.focus();
    busy = true;
    error = '';
    try {
      await signIn(password); // (reloads the page)
    } catch (err) {
      error = err.message;
      password = '';
      busy = false;
      input?.focus();
    }
  }
</script>

<div class="signin">
  <form class="card" onsubmit={submit}>
    <div class="brand"><span class="logo"><Icon name="wave" /></span>Playlister</div>
    <h1>Sign in</h1>
    <p>This Playlister has a password.</p>
    <label>
      <span>Password</span>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="input"
        type="password"
        bind:this={input}
        bind:value={password}
        autocomplete="current-password"
        autofocus
        disabled={busy}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? 'signin-error' : undefined}
      />
    </label>
    {#if error}<p class="error" id="signin-error" role="alert"><Icon name="alert" />{error}</p>{/if}
    <button class="btn primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    <p class="fine">Forgot it? On the computer Playlister runs on, remove <code>password</code> from <code>data/settings.json</code> (or change <code>PLAYLISTER_PASSWORD</code>), then restart it.</p>
  </form>
</div>

<style>
  .signin {
    display: grid;
    place-items: center;
    min-height: 100dvh;
    padding: 24px 16px;
    background:
      radial-gradient(60% 50% at 20% 0%, rgb(139 123 255 / 0.22), transparent 70%),
      radial-gradient(50% 50% at 90% 10%, rgb(62 197 255 / 0.1), transparent 70%),
      var(--bg);
  }
  .card {
    display: grid;
    gap: 12px;
    width: min(380px, 100%);
    padding: 28px 28px 24px;
    border: 1px solid var(--border-2);
    border-radius: 20px;
    background: var(--panel);
    box-shadow: 0 40px 120px -20px rgb(0 0 0 / 0.85);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    font-weight: 700;
  }
  .logo {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 9px;
    background: linear-gradient(135deg, #8b7bff, #3ec5ff);
    color: #fff;
  }
  h1 {
    margin: 10px 0 0;
    font-size: 26px;
    font-weight: 800;
    letter-spacing: -0.03em;
  }
  p {
    margin: 0;
    color: var(--text-2);
    font-size: 13.5px;
  }
  label {
    display: grid;
    gap: 6px;
    margin-top: 6px;
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 600;
  }
  .btn {
    height: 42px;
    margin-top: 4px;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--danger);
  }
  .fine {
    margin-top: 6px;
    color: var(--text-3);
    font-size: 12px;
    line-height: 1.5;
  }
  code {
    padding: 0 4px;
    border-radius: 4px;
    background: var(--panel-2);
    color: var(--text-2);
    font-size: 11.5px;
  }
</style>
