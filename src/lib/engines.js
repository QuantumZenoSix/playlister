/**
 * Playback engines behind the player. Each one has:
 *   load(target, { at }) → Promise   start playing `target`, `at` seconds in (resolves once it's loading/playing)
 *   play(), pause(), seek(seconds), setVolume(0–1), setMuted(bool), stop(),
 *   loaded() → how far in it has loaded (seconds; 0: can't tell)
 * and reports through the `on` callbacks it's given:
 *   on.state(paused), on.time(seconds, duration), on.ended(), on.error(message)
 *
 * - AudioEngine: an <audio> element (local files, Bandcamp streams)
 * - YouTubeEngine: the YouTube IFrame Player API (needs a visible host element)
 * - SpotifyEngine: Spotify's iFrame (embed) API. Full tracks when you're logged in to Spotify in
 *   this browser, 30-second previews otherwise. It has no volume control.
 */

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Couldn’t load ${new URL(src).hostname}`));
    document.head.append(s);
  });
}

export class AudioEngine {
  constructor(on) {
    this.on = on;
    const a = (this.a = new Audio());
    a.preload = 'auto';
    a.addEventListener('play', () => on.state(false));
    a.addEventListener('pause', () => on.state(true));
    a.addEventListener('timeupdate', () => on.time(a.currentTime, Number.isFinite(a.duration) ? a.duration : 0));
    a.addEventListener('durationchange', () => on.time(a.currentTime, Number.isFinite(a.duration) ? a.duration : 0));
    a.addEventListener('ended', () => on.ended());
    a.addEventListener('error', () => {
      if (a.getAttribute('src')) on.error('the browser couldn’t play it (unsupported format or unreachable)');
    });
  }
  async load(url, { at = 0 } = {}) {
    const a = this.a;
    const n = (this.loads = (this.loads ?? 0) + 1);
    a.src = url;
    if (at > 0) {
      // (Once the browser knows the file's length; skipped if another one was loaded since.)
      const go = () => n === this.loads && (a.currentTime = at);
      if (a.readyState >= 1) go();
      else a.addEventListener('loadedmetadata', go, { once: true });
    }
    await a.play().catch(() => {}); // a real failure arrives as an 'error' event
  }
  play() {
    this.a.play().catch(() => {});
  }
  pause() {
    this.a.pause();
  }
  seek(s) {
    this.a.currentTime = s;
  }
  loaded() {
    const { buffered: b, currentTime: t } = this.a;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && t <= b.end(i)) return b.end(i);
    return 0;
  }
  setVolume(v) {
    this.a.volume = v;
  }
  setMuted(m) {
    this.a.muted = m;
  }
  stop() {
    this.a.pause();
    this.a.removeAttribute('src');
    this.a.load();
  }
}

let youTubeApi = null;
function loadYouTubeApi() {
  youTubeApi ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT);
    };
    loadScript('https://www.youtube.com/iframe_api').catch((err) => {
      youTubeApi = null;
      reject(err);
    });
  });
  return youTubeApi;
}

const YT_ERRORS = {
  2: 'that video id isn’t valid',
  5: 'the video player hit an error',
  100: 'the video was removed or is private',
  101: 'the owner doesn’t allow it to be played on other sites',
  150: 'the owner doesn’t allow it to be played on other sites',
};

/**
 * A video YouTube's player won't start: its "Sign in to confirm you're not a bot" screen (common on
 * a VPN) doesn't report an error, the video just never plays. So a video that hasn't started after
 * this long (counting only while the page is visible, and not once you've paused it) counts as
 * failed, and the player moves on to the track's next source.
 */
const YT_START_WITHIN = 10_000;

export class YouTubeEngine {
  constructor(on, host) {
    this.on = on;
    this.host = host;
    this.p = null;
    this.timer = 0;
    this.started = false; // the current video has played
    this.startAt = 0; // where it was asked to start (seconds)
    this.waited = 0; // ms it has been waiting to start (while the page is visible)
    this.held = false; // you paused it before it started: don't count that as failing
  }
  async load(id, { at = 0 } = {}) {
    const YT = await loadYouTubeApi();
    this.started = false;
    this.startAt = at;
    this.waited = 0;
    this.held = false;
    if (!this.p) {
      const el = document.createElement('div');
      this.host.replaceChildren(el);
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('the YouTube player didn’t load')), 20_000);
        this.p = new YT.Player(el, {
          videoId: id,
          host: 'https://www.youtube-nocookie.com',
          width: '100%',
          height: '100%',
          playerVars: { autoplay: 1, rel: 0, playsinline: 1, ...(at > 0 ? { start: Math.floor(at) } : {}) },
          events: {
            onReady: () => {
              clearTimeout(t);
              this.p.playVideo();
              resolve();
            },
            onStateChange: (e) => {
              if (e.data === YT.PlayerState.PLAYING) {
                this.started = true;
                this.on.state(false);
              }
              else if (e.data === YT.PlayerState.PAUSED) this.on.state(true);
              else if (e.data === YT.PlayerState.ENDED) {
                this.on.state(true);
                this.on.ended();
              }
            },
            onError: (e) => this.on.error(YT_ERRORS[e.data] ?? 'YouTube couldn’t play it', { youtube: e.data }),
          },
        });
      });
    } else {
      this.p.loadVideoById({ videoId: id, startSeconds: at });
    }
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const t = this.p?.getCurrentTime?.() || 0;
      if (this.p?.getCurrentTime) this.on.time(t, this.p.getDuration() || 0);
      if (t > this.startAt + 0.5) this.started = true;
      // Not started yet: give it a while, then call it failed (see YT_START_WITHIN).
      if (!this.started && !this.held && !document.hidden) {
        this.waited += 400;
        if (this.waited >= YT_START_WITHIN) {
          this.held = true; // (once)
          this.on.error('it didn’t start (YouTube may be asking to confirm you’re not a bot, which happens on a VPN)', { youtube: 'stalled' });
        }
      }
    }, 400);
  }
  play() {
    this.held = false;
    this.p?.playVideo?.();
  }
  pause() {
    this.held = true;
    this.p?.pauseVideo?.();
  }
  seek(s) {
    this.p?.seekTo?.(s, true);
  }
  loaded() {
    const f = this.p?.getVideoLoadedFraction?.() ?? 0;
    return f * (this.p?.getDuration?.() || 0);
  }
  setVolume(v) {
    this.p?.setVolume?.(Math.round(v * 100));
  }
  setMuted(m) {
    if (m) this.p?.mute?.();
    else this.p?.unMute?.();
  }
  stop() {
    clearInterval(this.timer);
    this.p?.stopVideo?.();
  }
}

let spotifyApi = null;
function loadSpotifyApi() {
  spotifyApi ??= new Promise((resolve, reject) => {
    window.onSpotifyIframeApiReady = (api) => resolve(api);
    loadScript('https://open.spotify.com/embed/iframe-api/v1').catch((err) => {
      spotifyApi = null;
      reject(err);
    });
  });
  return spotifyApi;
}

export class SpotifyEngine {
  constructor(on, host) {
    this.on = on;
    this.host = host;
    this.c = null;
    this.last = 0;
    this.endedFor = null;
    this.uri = null;
    this.endTimer = 0;
    this.startAt = 0;
    this.startChecked = true;
  }
  /**
   * Starting partway in (`at`): the embed's own way, loadUri's startAt (whole seconds), which it
   * applies when play() is called. A seek right after play() doesn't do: the embed says it's
   * playing before the track has loaded, and with full tracks the track then starts from 0:00
   * anyway. In case startAt doesn't take either, #update checks once it really plays.
   */
  async load(uri, { at = 0 } = {}) {
    const api = await loadSpotifyApi();
    clearTimeout(this.endTimer);
    this.uri = uri;
    this.endedFor = null;
    this.startAt = at >= 1 ? Math.floor(at) : 0;
    this.startChecked = !this.startAt;
    if (!this.c) {
      const el = document.createElement('div');
      this.host.replaceChildren(el);
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('the Spotify player didn’t load')), 20_000);
        api.createController(el, { uri, width: '100%', height: 80 }, (c) => {
          this.c = c;
          c.addListener('ready', () => {
            clearTimeout(t);
            resolve();
          });
          c.addListener('playback_update', (e) => this.#update(e.data ?? {}));
        });
      });
      // (Made with the track loaded at its start: loaded again, from `at`.)
      if (this.startAt) this.c.loadUri(uri, false, this.startAt);
    } else if (this.startAt) {
      this.c.loadUri(uri, false, this.startAt);
    } else {
      this.c.loadUri(uri);
    }
    this.c.play();
  }
  #update({ isPaused, isBuffering, position = 0, duration = 0 }) {
    // Started partway in: once it really plays (its position moving), if it began well before
    // that point anyway, one seek there (unless that's past the end: a preview is shorter).
    if (!this.startChecked && !isPaused && !isBuffering && position > 0 && duration > 0) {
      this.startChecked = true;
      if (position < (this.startAt - 3) * 1000 && this.startAt < duration / 1000 - 3) this.c.seek(this.startAt);
    }
    this.on.time(position / 1000, duration / 1000);
    this.on.state(Boolean(isPaused));
    // The embed doesn't announce the end: a stop at (or a jump back to 0 from) the end counts, and
    // so does sitting at the end with no more updates (how a preview ends: still "playing").
    const atEnd = duration > 0 && (position >= duration - 800 || (position === 0 && this.last >= duration - 1500));
    clearTimeout(this.endTimer);
    if (atEnd && isPaused) this.#end();
    else if (duration > 0 && position >= duration - 800) this.endTimer = setTimeout(() => this.#end(), 2000);
    this.last = position;
  }
  #end() {
    if (this.endedFor === this.uri) return;
    this.endedFor = this.uri;
    this.on.ended();
  }
  play() {
    this.c?.resume();
  }
  pause() {
    this.c?.pause();
  }
  seek(s) {
    this.c?.seek(s);
  }
  setVolume() {}
  setMuted() {}
  loaded() {
    return 0; // (Spotify's player doesn't say)
  }
  stop() {
    clearTimeout(this.endTimer);
    this.c?.pause();
  }
}
