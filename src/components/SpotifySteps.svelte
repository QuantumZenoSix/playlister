<script>
  /** How to get a Spotify API key (Client ID + secret), shown where it's asked for. */
  let { action = 'Save' } = $props();
  const redirect = `http://127.0.0.1:${location.port || '4173'}/`;
</script>

<ol class="steps">
  <li>
    Open the <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">Spotify Developer Dashboard</a>
    and log in with your usual Spotify account: it must have <b>Spotify Premium</b> (Spotify’s rule for these apps since February
    2026; if Premium lapses, the app stops working until it’s back). The first time, accept the developer terms, and confirm your
    email if Spotify asks.
  </li>
  <li>
    Press <b>Create app</b> and fill in:
    <ul>
      <li><b>App name</b> and <b>description</b>: anything, e.g. “Playlister”</li>
      <li>
        <b>Redirect URI</b>: <code>{redirect}</code> (Spotify sends you back there if you connect your account to add what you're
        playing), then press <b>Add</b>
      </li>
      <li><b>Which API/SDKs are you planning to use?</b> tick <b>Web API</b></li>
    </ul>
    Agree to the terms and press <b>Save</b>.
  </li>
  <li>
    In your new app, open <b>Settings</b>. Copy the <b>Client ID</b>, then press <b>View client secret</b> and copy the
    <b>Client secret</b>.
  </li>
  <li>Paste both here and press <b>{action}</b>. Playlister checks them with Spotify straight away.</li>
</ol>

<style>
  .steps {
    margin: 0;
    padding-left: 20px;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.6;
  }
  .steps > li + li {
    margin-top: 8px;
  }
  .steps ul {
    margin: 4px 0;
    padding-left: 18px;
    list-style: disc;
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
    font-size: 12px;
    user-select: all;
  }
</style>
