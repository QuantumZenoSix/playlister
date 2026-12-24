<script>
  import Icon from './Icon.svelte';

  let { open = false } = $props();
</script>

<details class="help" {open}>
  <summary><Icon name="help" />Where do I get this file?</summary>
  <ol>
    <li>
      Sign in at
      <a href="https://www.spotify.com/account/privacy/" target="_blank" rel="noopener noreferrer">spotify.com → Account → Privacy settings</a>.
    </li>
    <li>Under <b>Download your data</b>, tick <b>Account data</b> and press <b>Request data</b>. Confirm the email Spotify sends you.</li>
    <li>When it’s ready (usually within a few days) Spotify emails you a download link.</li>
    <li>
      Download it, usually <code>my_spotify_data.zip</code>, and pick that zip. There’s no need to unzip it.
    </li>
    <li>
      Already unzipped it? Pick <code>Playlist1.json</code> from its <b>Spotify Account Data</b> folder instead. Big libraries also have
      <code>Playlist2.json</code>, <code>Playlist3.json</code>, …: those are read automatically, from the zip or from the same folder.
    </li>
  </ol>
  <p>
    You don’t need the “Extended streaming history” download for this: only your playlists are imported. (That one is for Stats, which can add what
    you’ve played on Spotify.)
  </p>
</details>

<style>
  .help {
    margin: 0 0 16px;
    color: var(--text-2);
    font-size: 12.5px;
    line-height: 1.6;
  }
  summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--accent-2);
    font-weight: 600;
    cursor: pointer;
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:hover {
    color: #fff;
  }
  .help[open] {
    padding: 12px 14px;
    border-radius: 12px;
    background: rgb(139 123 255 / 0.07);
    box-shadow: inset 0 0 0 1px rgb(139 123 255 / 0.22);
  }
  .help[open] summary {
    margin-bottom: 6px;
  }
  ol {
    margin: 0;
    padding-left: 20px;
  }
  li + li {
    margin-top: 4px;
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
  p {
    margin: 8px 0 0;
    color: var(--text-3);
  }
</style>
