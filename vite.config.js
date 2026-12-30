import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playlister } from './server/plugin.js';

export default defineConfig(({ mode }) => {
  // The server's own setup, from the environment or a local .env file: what has to be known before
  // Playlister starts. Everything else (music folder, Spotify key…) is set in the app: Settings,
  // saved in the data folder.
  const env = loadEnv(mode, process.cwd(), '');
  const host = env.HOST || '127.0.0.1';
  // Names other than localhost and IP addresses you'll open it by (Vite refuses unknown names, which
  // keeps other websites from reaching it through DNS tricks): ALLOWED_HOSTS=nas.example.ts.net,…
  const allowedHosts = env.ALLOWED_HOSTS ? env.ALLOWED_HOSTS.split(',').map((h) => h.trim()).filter(Boolean) : undefined;

  return {
    plugins: [
      svelte(),
      playlister({
        dataDir: env.DATA_DIR,
        password: env.PLAYLISTER_PASSWORD,
        open: env.PLAYLISTER_OPEN === '1',
        // (Set by the Docker image: where it mounts your music, /music.)
        musicMount: env.PLAYLISTER_MUSIC_MOUNT,
        // (Passed in by compose.yaml: those folders as they are on your computer, to show them so.)
        hostMusic: env.PLAYLISTER_HOST_MUSIC,
        // (Set by the image: a folder of yours mounted for files to bring in, /files; compose.yaml
        // names which, your Downloads unless DOCKER_FILES_DIR says.)
        filesMount: env.PLAYLISTER_FILES_MOUNT,
        hostFiles: env.PLAYLISTER_HOST_FILES,
        hostData: env.PLAYLISTER_HOST_DATA,
        hostHome: env.PLAYLISTER_HOST_HOME,
        // (Settings that moved out of .env: a warning if they're still in it. With Docker, Compose
        // passes their names on as PLAYLISTER_OLD_ENV.)
        oldEnv: [
          ...['MUSIC_DIR', 'SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET'].filter((k) => env[k]),
          ...String(env.PLAYLISTER_OLD_ENV ?? '').split(/\s+/).filter(Boolean),
        ],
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
      // No cross-origin requests: Vite's default lets any page on localhost (another app, another
      // port) through, which without a password could use Playlister's API (and read your keys).
      cors: false,
    },
    preview: { host, port: 4173, allowedHosts, cors: false },
  };
});
