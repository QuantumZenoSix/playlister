import path from 'node:path';
import { createApi } from './api.js';
import { expandHome, tildify } from './util.js';

/**
 * Vite plugin that mounts the Playlister API on both `vite` (dev) and `vite preview`,
 * so a single command runs the whole app.
 *
 * @param {{ musicDir?: string, dataDir?: string, spotifyClientId?: string, spotifyClientSecret?: string }} options
 *   defaults; the in-app settings win
 */
export function playlister(options = {}) {
  let api;
  let dataDir;

  async function announce(server) {
    const { musicDir } = await api.library.config();
    server.config.logger.info(
      ['', '  ♪ Playlister', `    Library data: ${tildify(dataDir)}`, `    Local music:  ${tildify(musicDir)}`, ''].join('\n'),
    );
  }

  return {
    name: 'playlister-api',
    configResolved(config) {
      const resolve = (p) => path.resolve(config.root, expandHome(p));
      dataDir = resolve(options.dataDir || 'data');
      const spotifyApi =
        options.spotifyClientId && options.spotifyClientSecret
          ? { clientId: options.spotifyClientId, clientSecret: options.spotifyClientSecret }
          : null;
      api = createApi({ root: config.root, dataDir, musicDir: resolve(options.musicDir || '~/Music'), spotifyApi });
    },
    configureServer(server) {
      server.middlewares.use(api.middleware);
      announce(server).catch(() => {});
      api.library.warm().catch(() => {});
      // A restart (after a server-code change) closes this server and starts a new library.
      server.httpServer?.once('close', () => api.library.dispose().catch(() => {}));
    },
    configurePreviewServer(server) {
      server.middlewares.use(api.middleware);
      announce(server).catch(() => {});
      api.library.warm().catch(() => {});
      server.httpServer?.once('close', () => api.library.dispose().catch(() => {}));
    },
  };
}
