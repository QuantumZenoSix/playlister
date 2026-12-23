import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playlister } from './server/plugin.js';

export default defineConfig(({ mode }) => {
  // Optional defaults from the environment or a local .env file (the in-app settings win).
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [
      svelte(),
      playlister({
        musicDir: env.MUSIC_DIR,
        dataDir: env.DATA_DIR,
        spotifyClientId: env.SPOTIFY_CLIENT_ID,
        spotifyClientSecret: env.SPOTIFY_CLIENT_SECRET,
      }),
    ],
    server: {
      // 127.0.0.1 rather than "localhost" (which can mean only IPv6 ::1): Spotify's sign-in sends
      // you back to http://127.0.0.1:<port>/. localhost still works; nothing outside this computer can reach it.
      host: '127.0.0.1',
      // The library CSVs, settings and backups are data, not source code — don't watch them.
      watch: { ignored: ['**/data/**', '**/*.csv', '**/*.CSV'] },
    },
    preview: { host: '127.0.0.1' },
  };
});
