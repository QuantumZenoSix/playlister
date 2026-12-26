import { mount } from 'svelte';
// Inter, served with the app (not from Google: nothing to wait for before the page can start, no
// request to Google, and it works where there's no internet). The browser fetches only the
// character sets a page uses.
import '@fontsource-variable/inter';
import './app.css';
import App from './App.svelte';

// Playlister lives at localhost: browsers keep per-site settings, and the one that lets Spotify's
// player see you're logged in (full tracks, not previews) is set there. 127.0.0.1 is only for
// coming back from Spotify's sign-in (?code=…), which then returns you to localhost itself.
const signingIn = /[?&](code|state|error|spotify-connected)=/.test(location.search);
if (location.hostname === '127.0.0.1' && !signingIn) {
  location.replace(location.href.replace('//127.0.0.1', '//localhost'));
}

export default mount(App, { target: document.getElementById('app') });
