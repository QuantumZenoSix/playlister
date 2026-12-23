import path from 'node:path';
import { createApi } from './api.js';
import { expandHome, tildify } from './util.js';

/**
 * Vite plugin that mounts the Playlister API on both `vite` (dev) and `vite preview`,
 * so a single command runs the whole app.
 *
 * @param {{ musicDir?: string, dataDir?: string }} options  defaults; the in-app settings win
 */
export function playlister(options = {}) {
  let api;
  let dataDir;

  async function announce(server) {
    const { musicDir } = await api.library.config();
    server.config.logger.info(
      ['', '  ♪ Playlister', `    Library data: ${tildify(dataDir)}`, `    Music folder: ${tildify(musicDir)}`, ''].join('\n'),
    );
  }

  return {
    name: 'playlister-api',
    configResolved(config) {
      const resolve = (p) => path.resolve(config.root, expandHome(p));
      dataDir = resolve(options.dataDir || 'data');
      api = createApi({ root: config.root, dataDir, musicDir: resolve(options.musicDir || '~/Music') });
    },
    configureServer(server) {
      server.middlewares.use(api.middleware);
      announce(server).catch(() => {});
      api.library.warm().catch(() => {});
    },
    configurePreviewServer(server) {
      server.middlewares.use(api.middleware);
      announce(server).catch(() => {});
      api.library.warm().catch(() => {});
    },
  };
}
