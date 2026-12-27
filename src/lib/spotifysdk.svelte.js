/**
 * Full Spotify tracks in this browser, through your Spotify account. Spotify's Web Playback SDK
 * makes the page a Spotify Connect player (in Spotify's list of devices as "Playlister"), which
 * plays whole tracks for a Premium account, on phones too, where Spotify's embedded player
 * (engines.js SpotifyEngine) only plays previews. Used when your account is connected with
 * permission to play (Settings) and it isn't turned off in this browser. If it can't play here (no
 * Premium, a browser without the DRM Spotify needs, a refused sign-in), Spotify's embedded player
 * takes over for the rest of the session.
 *
 * The page gets short-lived access tokens from the server (GET /api/spotify/playback/token), and
 * the server starts each track on this player (POST /api/spotify/playback/play): one request to
 * Spotify's API per track. Pausing, seeking and the volume are the SDK's own, with no requests.
 * Browsers only let it make sound after a press on the page, so presses unlock it
 * (activateElement) until one has.
 */
import { api } from './api.js';
import { store } from './store.svelte.js';
import { toast } from './toast.svelte.js';

const OFF_KEY = 'playlister:spotify-sdk-off';
function savedOff() {
  try {
    return localStorage.getItem(OFF_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * off: turned off in this browser (Settings); status: 'idle' | 'starting' | 'ready' | 'failed';
 * error: why it can't play here (this session); insecure: that's because the page isn't https://.
 */
export const spotifySdk = $state({ off: savedOff(), status: 'idle', error: '', insecure: false });

/**
 * Spotify's tracks are copy-protected (DRM), and browsers only let a page use that on https://,
 * or on the computer it comes from (http://localhost, http://127.0.0.1): not on http:// from
 * another device (your phone, over your network or Tailscale).
 */
const secure = () => typeof window !== 'undefined' && window.isSecureContext && typeof navigator.requestMediaKeySystemAccess === 'function';

/** Your account allows it, and it isn't turned off in this browser. */
export const sdkWanted = () => Boolean(store.info?.spotifyUser?.canStream) && !spotifySdk.off;
/** …and it hasn't failed here this session: Spotify tracks play through it. */
export const sdkUsable = () => sdkWanted() && spotifySdk.status !== 'failed';

/** Settings: on or off in this browser (on again after a failure: it tries again). */
export function setSdkOff(off) {
  spotifySdk.off = off;
  try {
    if (off) localStorage.setItem(OFF_KEY, '1');
    else localStorage.removeItem(OFF_KEY);
  } catch {}
  if (!off && spotifySdk.status === 'failed') {
    reset();
    prepareSpotifySdk();
  }
}

/** After it failed: try again (Settings). */
export function retrySpotifySdk() {
  reset();
  prepareSpotifySdk();
}

/** An error that means it can't play here at all (Spotify's embedded player takes over). */
const fatal = (message) => Object.assign(new Error(message), { sdkFatal: true });

let script = null;
function loadSdk() {
  script ??= new Promise((resolve, reject) => {
    if (window.Spotify?.Player) return resolve(window.Spotify);
    window.onSpotifyWebPlaybackSDKReady = () => resolve(window.Spotify);
    const s = document.createElement('script');
    s.src = 'https://sdk.scdn.co/spotify-player.js';
    s.async = true;
    s.onerror = () => {
      script = null;
      reject(new Error('Spotify’s player didn’t load'));
    };
    document.head.append(s);
  });
  return script;
}

let player = null; // the SDK's Spotify.Player
let deviceId = ''; // its id among your Spotify devices, once ready
let connecting = null; // Promise<deviceId>
let pending = null; // { resolve, reject } of the connection under way
let activated = false; // a press has unlocked its sound
let engine = null; // the SpotifySdkEngine listening

const deviceName = () => (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'Playlister (phone)' : 'Playlister');

async function token() {
  const { accessToken } = await api('/spotify/playback/token', { background: true });
  return accessToken;
}

function fail(message, { insecure = false } = {}) {
  spotifySdk.status = 'failed';
  spotifySdk.error = message;
  spotifySdk.insecure = insecure;
}

function reset() {
  try {
    player?.disconnect();
  } catch {}
  player = null;
  deviceId = '';
  connecting = null;
  pending = null;
  activated = false;
  Object.assign(spotifySdk, { status: 'idle', error: '', insecure: false });
}

function listen(p) {
  p.addListener('ready', ({ device_id }) => {
    deviceId = device_id;
    spotifySdk.status = 'ready';
    pending?.resolve(device_id);
  });
  // (Gone from your Spotify devices: offline, or the phone put it to sleep. The next track connects it again.)
  p.addListener('not_ready', () => {
    deviceId = '';
    connecting = null;
  });
  p.addListener('player_state_changed', (s) => engine?.state(s));
  const fatalOn = (why) => ({ message } = {}) => {
    const err = fatal(why + (message ? ` (${message})` : ''));
    fail(err.message);
    pending?.reject(err);
    engine?.failed(err);
  };
  p.addListener('initialization_error', fatalOn('this browser can’t play Spotify’s full tracks'));
  p.addListener('authentication_error', fatalOn('Spotify didn’t accept the connection: connect your Spotify account again in Settings'));
  p.addListener('account_error', fatalOn('full tracks need Spotify Premium'));
  p.addListener('playback_error', ({ message } = {}) => engine?.playbackError(message));
  p.addListener('autoplay_failed', () => engine?.autoplayFailed());
}

async function start() {
  if (!secure()) {
    const why = 'this page isn’t https://, and browsers only let Spotify’s player play on https:// pages';
    fail(why, { insecure: true });
    throw fatal(why);
  }
  spotifySdk.status = 'starting';
  spotifySdk.error = '';
  spotifySdk.insecure = false;
  let Spotify;
  try {
    Spotify = await loadSdk();
  } catch (err) {
    fail(err.message);
    throw fatal(err.message);
  }
  if (!player) {
    player = new Spotify.Player({ name: deviceName(), getOAuthToken: (cb) => token().then(cb, () => cb('')), volume: 1 });
    listen(player);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      fail('Spotify’s player didn’t answer');
      pending?.reject(fatal('Spotify’s player didn’t answer'));
    }, 20_000);
    pending = {
      resolve: (id) => (clearTimeout(timer), (pending = null), resolve(id)),
      reject: (err) => (clearTimeout(timer), (pending = null), reject(err)),
    };
    player.connect().then(
      (ok) => ok || pending?.reject(fatal('Spotify’s player couldn’t connect')),
      (err) => pending?.reject(fatal(`Spotify’s player couldn’t connect (${err?.message ?? err})`)),
    );
  });
}

/** This browser's Spotify player, connected → its device id. `fresh`: connect it again first. */
function connect({ fresh = false } = {}) {
  if (!sdkUsable()) return Promise.reject(fatal(spotifySdk.error || 'Spotify isn’t set up to play full tracks here'));
  if (fresh) {
    try {
      player?.disconnect();
    } catch {}
    deviceId = '';
    connecting = null;
  }
  if (deviceId && !fresh) return Promise.resolve(deviceId);
  connecting ??= start().catch((err) => {
    connecting = null;
    throw err;
  });
  return connecting;
}

/** Started with the page (when it's wanted), so it's ready before the first Spotify track. */
export function prepareSpotifySdk() {
  if (sdkUsable() && spotifySdk.status === 'idle') connect().catch(() => {});
}

/** Unlocks its sound: browsers only allow that during a press. */
function activate() {
  if (!player || activated) return;
  activated = true;
  Promise.resolve(player.activateElement?.()).catch(() => (activated = false));
}
if (typeof window !== 'undefined') {
  for (const type of ['pointerup', 'keydown']) window.addEventListener(type, activate, { capture: true, passive: true });
}

/**
 * The engine (engines.js's interface: load, play, pause, seek, setVolume, setMuted, loaded, stop;
 * on.state / time / ended / error) that plays through this browser's Spotify player.
 */
export class SpotifySdkEngine {
  constructor(on) {
    this.on = on;
    this.uri = null;
    this.endedFor = null;
    this.started = false;
    this.near = false; // (within a couple of seconds of its end)
    this.paused = true;
    this.volume = 1;
    this.muted = false;
    this.timer = 0;
    this.watchdog = 0;
    this.nudged = false;
  }
  async load(uri, { at = 0 } = {}) {
    engine = this;
    this.uri = uri;
    this.endedFor = null;
    this.started = false;
    this.near = false;
    this.nudged = false;
    clearTimeout(this.watchdog);
    const n = (this.loads = (this.loads ?? 0) + 1);
    const stale = () => n !== this.loads || this.uri !== uri; // (another track asked for since, or stopped)
    let device = await connect();
    if (stale()) return;
    const go = () => api('/spotify/playback/play', { method: 'POST', body: { deviceId: device, uri, positionMs: Math.round(at * 1000) }, background: true });
    try {
      await go();
    } catch (err) {
      if (err.code !== 'no-device') throw err;
      device = await connect({ fresh: true }); // (it had dropped out of your Spotify devices: once more)
      if (stale()) return;
      await go();
    }
    if (this.uri === null) {
      // (Stopped while Spotify was being asked: it mustn't play on with nothing in Playlister showing it.)
      Promise.resolve(player?.pause()).catch(() => {});
      return;
    }
    if (stale()) return;
    this.watchdog = setTimeout(() => {
      if (this.uri === uri && !this.started) this.on.error('Spotify’s player didn’t start it');
    }, 15_000);
  }
  /** The SDK's player_state_changed (and its state, asked for while it plays). */
  state(s) {
    if (!this.uri || engine !== this) return;
    if (!s) {
      // (This browser isn't the one playing any more: Spotify moved to another device, or stopped.)
      if (this.near) return this.#end();
      return this.#setPaused(true);
    }
    const cur = s.track_window?.current_track;
    const mine = Boolean(cur) && [cur.uri, cur.linked_from?.uri].includes(this.uri);
    if (!mine) {
      // Spotify carried on with something of its own after this track (its autoplay): that's the end.
      if (this.started && this.near) this.#end();
      return;
    }
    this.started = true;
    clearTimeout(this.watchdog);
    const pos = (s.position || 0) / 1000;
    const dur = (s.duration || 0) / 1000;
    // At its end, Spotify stops the track and puts it back to 0:00.
    if (s.paused && this.near && pos < 1) return this.#end();
    this.near = dur > 0 && pos >= dur - 2.5;
    this.pos = pos;
    this.on.time(pos, dur);
    this.#setPaused(Boolean(s.paused));
  }
  #setPaused(p) {
    if (p !== this.paused) {
      this.paused = p;
      this.on.state(p);
    }
    // (The SDK tells of changes, not of time going by: while it plays, its state is asked for.
    // That's the SDK's own, in the page: no requests.)
    if (!p && !this.timer) {
      this.timer = setInterval(() => {
        Promise.resolve(player?.getCurrentState())
          .then((s) => engine === this && this.state(s))
          .catch(() => {});
      }, 500);
    } else if (p) this.#stopTimer();
  }
  #stopTimer() {
    clearInterval(this.timer);
    this.timer = 0;
  }
  #end() {
    if (this.endedFor === this.uri) return;
    this.endedFor = this.uri;
    this.near = false;
    this.#stopTimer();
    this.paused = true;
    try {
      player?.pause(); // (not Spotify's autoplay: what plays next is Playlister's)
    } catch {}
    this.on.ended();
  }
  /** Can't play here at all (from the SDK's errors). */
  failed(err) {
    if (this.uri) this.on.error(err.message, { sdkFatal: true });
  }
  playbackError(message) {
    if (this.uri && !this.started) this.on.error(`Spotify couldn’t play it${message ? ` (${message})` : ''}`);
  }
  /** The browser wouldn't let it start without a press: paused, waiting for ▶. */
  autoplayFailed() {
    activated = false;
    // (Told as paused even if it was already: the player shows ▶, which then plays it.)
    this.#stopTimer();
    this.paused = true;
    this.on.state(true);
    if (!this.nudged) {
      this.nudged = true;
      toast('Your browser wants a tap before Spotify can play: press ▶', 'wait', { duration: 8000 });
    }
  }
  play() {
    activate();
    Promise.resolve(player?.getCurrentState())
      .then((s) => {
        if (s || !this.uri) return player?.resume();
        // (This browser isn't Spotify's player any more, say its app took over meanwhile: resume
        // does nothing then. The track starts again here, where it was.)
        return this.load(this.uri, { at: this.pos ?? 0 });
      })
      .catch(() => {});
  }
  pause() {
    Promise.resolve(player?.pause()).catch(() => {});
  }
  seek(s) {
    this.near = false;
    Promise.resolve(player?.seek(Math.round(s * 1000))).catch(() => {});
  }
  setVolume(v) {
    this.volume = v;
    Promise.resolve(player?.setVolume(this.muted ? 0 : v)).catch(() => {});
  }
  setMuted(m) {
    this.muted = m;
    Promise.resolve(player?.setVolume(m ? 0 : this.volume)).catch(() => {});
  }
  loaded() {
    return 0; // (the SDK doesn't say)
  }
  stop() {
    this.uri = null;
    clearTimeout(this.watchdog);
    this.#stopTimer();
    this.paused = true;
    Promise.resolve(player?.pause()).catch(() => {});
  }
}
