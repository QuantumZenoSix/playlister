import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playlister } from './server/plugin.js';

export default defineConfig(({ mode }) => {
  // Optional defaults from the environment or a local .env file (the in-app settings win).
  const env = loadEnv(mode, process.cwd(), '');
  const host = env.HOST || '127.0.0.1';
  // Names other than localhost and IP addresses you'll open it by (Vite refuses unknown names, which
  // keeps other websites from reaching it through DNS tricks): ALLOWED_HOSTS=nas.example.ts.net,…
  const allowedHosts = env.ALLOWED_HOSTS ? env.ALLOWED_HOSTS.split(',').map((h) => h.trim()).filter(Boolean) : undefined;

  return {
    plugins: [
      svelte(),
      playlister({
        musicDir: env.MUSIC_DIR,
        dataDir: env.DATA_DIR,
        spotifyClientId: env.SPOTIFY_CLIENT_ID,
        spotifyClientSecret: env.SPOTIFY_CLIENT_SECRET,
        password: env.PLAYLISTER_PASSWORD,
        open: env.PLAYLISTER_OPEN === '1',
      }),
    ],
    server: {
      // 127.0.0.1 rather than "localhost" (which can mean only IPv6 ::1): Spotify's sign-in sends
      // you back to http://127.0.0.1:<port>/. localhost still works; nothing outside this computer can
      // reach it. HOST=0.0.0.0 listens on the network too (a server, a container): see auth.js.
      host,
      // One port however it runs (npm run dev, npm start, Docker): 4173, Vite's default for serving
      // the built app (vite preview), which the dev server uses too instead of its own 5173.
      // Spotify's sign-in comes back to http://127.0.0.1:<port>/, which must be a Redirect URI in
      // your Spotify app: one port, one Redirect URI. --port picks another.
      port: 4173,
      allowedHosts,
      // The library CSVs, settings and backups are data, not source code — don't watch them…
      watch: { ignored: ['**/data/**', '**/*.csv', '**/*.CSV'] },
      // …or serve them (the dev server serves the project folder; settings.json holds your keys).
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**', '*.CSV'] },
    },
    preview: { host, port: 4173, allowedHosts },
  };
});
