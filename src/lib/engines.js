/**
 * Playback engines behind the player. Each one has:
 *   load(target) → Promise   start playing `target` (resolves once it's loading/playing)
 *   play(), pause(), seek(seconds), setVolume(0–1), setMuted(bool), stop()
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
  async load(url) {
    this.a.src = url;
    await this.a.play().catch(() => {}); // a real failure arrives as an 'error' event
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

export class YouTubeEngine {
  constructor(on, host) {
    this.on = on;
    this.host = host;
    this.p = null;
    this.timer = 0;
  }
  async load(id) {
    const YT = await loadYouTubeApi();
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
          playerVars: { autoplay: 1, rel: 0, playsinline: 1 },
          events: {
            onReady: () => {
              clearTimeout(t);
              this.p.playVideo();
              resolve();
            },
            onStateChange: (e) => {
              if (e.data === YT.PlayerState.PLAYING) this.on.state(false);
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
      this.p.loadVideoById(id);
    }
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.p?.getCurrentTime) this.on.time(this.p.getCurrentTime() || 0, this.p.getDuration() || 0);
    }, 400);
  }
  play() {
    this.p?.playVideo?.();
  }
  pause() {
    this.p?.pauseVideo?.();
  }
  seek(s) {
    this.p?.seekTo?.(s, true);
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
  }
  async load(uri) {
    const api = await loadSpotifyApi();
    clearTimeout(this.endTimer);
    this.uri = uri;
    this.endedFor = null;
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
    } else {
      this.c.loadUri(uri);
    }
    this.c.play();
  }
  #update({ isPaused, position = 0, duration = 0 }) {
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
  stop() {
    clearTimeout(this.endTimer);
    this.c?.pause();
  }
}
