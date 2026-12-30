import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createApi } from './api.js';
import { expandHome } from './util.js';
import { createHostPaths } from './hostpaths.js';

/**
 * Vite plugin that mounts the Playlister API on both `vite` (dev) and `vite preview`,
 * so a single command runs the whole app.
 *
 * @param {{ dataDir?: string, password?: string, open?: boolean, musicMount?: string }} options the
 *   server's own setup (from .env): dataDir: where the library lives (DATA_DIR); password: everyone
 *   signs in with it (PLAYLISTER_PASSWORD; Settings → Password can't change it then); open: without
 *   a password, answer every address, not just this computer (PLAYLISTER_OPEN=1). See auth.js.
 *   musicMount: in a container, where the music is mounted (PLAYLISTER_MUSIC_MOUNT, set by the
 *   image: /music). hostMusic, hostData, hostHome: in a container, the music folder, the data
 *   folder and the home folder as they are on your computer (PLAYLISTER_HOST_*, from compose.yaml),
 *   so paths show as you know them (hostpaths.js). oldEnv: variables set that aren't read any more
 *   (a warning each). The rest is set in the app (Settings), and kept in the data folder.
 */
/**
 * The built app's files under /assets/ have their content's hash in their names (a new build makes
 * new names), so browsers may keep them for good: no round trip per file on every visit, which a
 * phone over Tailscale feels. (Vite's preview server marks everything no-cache; the page itself,
 * index.html, stays so, and so picks up a new build at once.)
 */
function cacheHashedAssets(req, res, next) {
  if (/^\/assets\/[^/?#]+-[\w-]{8}\.[a-z0-9]+(?:[?#]|$)/i.test(req.url ?? '')) {
    const writeHead = res.writeHead;
    res.writeHead = function (status, ...rest) {
      const headers = rest.find((r) => r && typeof r === 'object' && !Array.isArray(r));
      const type = String(this.getHeader('Content-Type') ?? Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '');
      // (Not the page itself, which Vite sends for an asset that isn't there, say a tab left open
      // from an older build: kept for a year, it would stand in for that file for good.)
      if ((status === 200 || status === 304) && !/text\/html/i.test(type)) {
        const forever = 'public, max-age=31536000, immutable';
        this.setHeader('Cache-Control', forever);
        if (headers) for (const k of Object.keys(headers)) if (k.toLowerCase() === 'cache-control') headers[k] = forever;
      }
      return writeHead.call(this, status, ...rest);
    };
  }
  next();
}

/**
 * Headers every answer gets: no other website may show Playlister in a frame (to trick clicks on
 * it), files are what their type says (nosniff), and other websites can't embed the API's answers
 * (a page probing <audio src=…/api/local/…> to learn which files you have).
 */
function securityHeaders(req, res, next) {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if ((req.url ?? '').startsWith('/api/')) res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  next();
}

export function playlister(options = {}) {
  let api;
  let dataDir;
  let hostPaths;

  async function announce(server) {
    const { musicDir, chosenMusicDir, settings } = await api.library.config();
    const show = hostPaths.shown;
    const inside = hostPaths.hostOf(musicDir) ? `  (in this container: ${musicDir})` : '';
    const music =
      chosenMusicDir !== musicDir ? `${show(musicDir)}${inside}  (Settings has ${show(chosenMusicDir)}, not in this container: your music here)` : `${show(musicDir)}${inside}`;
    const who = options.password
      ? 'everyone signs in (PLAYLISTER_PASSWORD)'
      : settings.password
        ? 'everyone signs in (Settings → Password)'
        : options.open
          ? 'anyone who can reach it, no password (PLAYLISTER_OPEN=1)'
          : 'this computer only (set a password to use it from elsewhere)';
    server.config.logger.info(
      ['', '  ♪ Playlister', `    Library data: ${show(dataDir)}${hostPaths.hostOf(dataDir) ? `  (next to compose.yaml; in this container: ${dataDir})` : ''}`, `    Local music:  ${music}`, `    Who can use it: ${who}`, ''].join('\n'),
    );
    // (A data folder Docker made by itself belongs to root: nothing could be saved.)
    const writable = await fsp.mkdir(dataDir, { recursive: true }).then(() => fsp.access(dataDir, fs.constants.W_OK)).then(() => true, () => false);
    if (!writable) {
      const uid = process.getuid?.();
      server.config.logger.warn(
        `  ⚠ Can't write to ${dataDir}: nothing can be saved. Make it writable by the user Playlister runs as${uid != null ? ` (uid ${uid})` : ''}.\n`,
      );
    }
    // (In a container, nothing mounted at /music: DOCKER_MUSIC_DIR isn't set, or isn't your music.)
    const mount = options.musicMount && path.resolve(options.musicMount);
    if (mount && !(await fsp.readdir(mount).catch(() => [])).length) {
      server.config.logger.warn(
        `  ⚠ ${mount} is empty: your music isn't mounted there. Set DOCKER_MUSIC_DIR in .env to the folder with your music, then docker compose up -d.\n`,
      );
    }
    // (Settings that moved out of .env: they'd do nothing there now.)
    const old = new Set(options.oldEnv ?? []);
    if (old.has('MUSIC_DIR')) {
      server.config.logger.warn(
        `  ⚠ MUSIC_DIR in .env isn't used any more: ${mount ? 'rename it DOCKER_MUSIC_DIR (until then, /music is ~/Music)' : 'the music folder is set in Settings → Local music folder'}.\n`,
      );
    }
    if (old.has('SPOTIFY_CLIENT_ID') || old.has('SPOTIFY_CLIENT_SECRET')) {
      server.config.logger.warn(
        '  ⚠ SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET in .env aren\'t used any more: the Spotify API key is set in Settings → Spotify API (enter it there once, then remove them).\n',
      );
    }
  }

  /**
   * The server listens on 127.0.0.1 (Spotify's sign-in sends you back there), but the address to
   * open is localhost: browsers keep per-site settings, and the one that lets Spotify's player see
   * you're logged in (full tracks rather than previews) is usually set for localhost.
   */
  function printLocalhost(server) {
    const print = server.printUrls.bind(server);
    server.printUrls = () => {
      if (server.resolvedUrls) server.resolvedUrls.local = server.resolvedUrls.local.map((u) => u.replace('//127.0.0.1:', '//localhost:'));
      print();
    };
  }

  return {
    name: 'playlister-api',
    configResolved(config) {
      const resolve = (p) => path.resolve(config.root, expandHome(p));
      dataDir = resolve(options.dataDir || 'data');
      // (In a container: /music and /data as they are on your computer, when compose.yaml says.)
      const mount = options.musicMount ? resolve(options.musicMount) : null;
      // (And a folder of yours for files to bring in, your Downloads say: /files.)
      const files = options.filesMount ? resolve(options.filesMount) : null;
      hostPaths = createHostPaths({
        mounts: [
          mount && options.hostMusic && { inside: mount, host: options.hostMusic },
          mount && options.hostData && { inside: dataDir, host: options.hostData },
          files && options.hostFiles && { inside: files, host: options.hostFiles },
        ].filter(Boolean),
        hostHome: options.hostHome || '',
      });
      api = createApi({
        root: config.root,
        dataDir,
        // The music folder until one is chosen in Settings: in a container, where the music is
        // mounted (/music); else ~/Music.
        musicDir: options.musicMount ? resolve(options.musicMount) : resolve('~/Music'),
        musicMount: options.musicMount ? resolve(options.musicMount) : null,
        filesMount: options.filesMount ? resolve(options.filesMount) : null,
        hostPaths,
        password: options.password || '',
        open: Boolean(options.open),
      });
    },
    configureServer(server) {
      printLocalhost(server);
      server.middlewares.use(securityHeaders);
      server.middlewares.use(api.middleware);
      announce(server).catch(() => {});
      api.library.warm().catch(() => {});
      // A restart (after a server-code change) closes this server and starts a new library.
      server.httpServer?.once('close', () => api.library.dispose().catch(() => {}));
    },
    configurePreviewServer(server) {
      printLocalhost(server);
      server.middlewares.use(securityHeaders);
      server.middlewares.use(cacheHashedAssets);
      server.middlewares.use(api.middleware);
      announce(server).catch(() => {});
      api.library.warm().catch(() => {});
      server.httpServer?.once('close', () => api.library.dispose().catch(() => {}));
    },
  };
}
