# Running Playlister in Docker

Playlister isn't a static site: the page needs its server, which keeps your library, plays your
local files and does the lookups on Spotify, YouTube and Bandcamp. The included `Dockerfile` runs
both. It's the recommended way to run Playlister, on your own computer as much as on a home
server, a NAS or a small VPS: it runs in the background, starts again with the machine, and your
phone and other devices can open it from the start (everyone signs in with the password).
Without Docker, see [Without Docker](#without-docker).

- [Before you start](#before-you-start)
- [Quick start (Docker Compose)](#quick-start-docker-compose)
- [With plain `docker run`](#with-plain-docker-run)
- [Settings](#settings)
- [Folders](#folders)
- [Bringing your library along](#bringing-your-library-along)
- [Opening it from other devices](#opening-it-from-other-devices)
- [Spotify](#spotify)
- [Updating, logs and backups](#updating-logs-and-backups)
- [Without Docker](#without-docker)
  - [From your phone, with Playlister on your computer](#from-your-phone-with-playlister-on-your-computer)
  - [As a service](#as-a-service)
- [Publishing an image (optional)](#publishing-an-image-optional)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Docker** with Compose (`docker compose version` should answer) on the machine that will run it.
- **A copy of this project** on that machine: `git clone` it (from a Git host, or straight from
  your computer over SSH: `git clone you@your-pc:path/to/playlister`), or copy the folder over,
  leaving out `node_modules` (`rsync -a --exclude node_modules --exclude data playlister/ you@server:playlister/`).
- **Your music** on that machine, or mounted there (a network share works).
- **A password.** Without one, Playlister only answers the machine it runs on; in a container, that
  means nobody. Everyone signs in with it.

The image (about 530 MB) holds Playlister's code and `yt-dlp` (a fallback for YouTube searches),
and nothing of yours: your library, settings and keys stay in the data folder you mount, and
`.dockerignore` keeps `data/`, `.env` files and personal exports out of the image.

## Quick start (Docker Compose)

From the project folder:

```sh
mkdir -p data                                          # create it yourself (see "Folders")
cat >> .env <<'EOF'                                    # (adds to .env, or makes it)
PLAYLISTER_PASSWORD=choose-a-good-one
MUSIC_DIR=/mnt/media/music
EOF
docker compose up -d --build
```

Then open `http://<that machine>:4173` and sign in. The first time, Playlister asks how to begin
(a Spotify export, an empty library, or a backup), as it does anywhere.

`docker compose ps` should show it as `(healthy)` after half a minute; `docker compose logs -f`
shows what it's doing, starting with:

```
  ♪ Playlister
    Library data: /data
    Local music:  /music
    Who can use it: everyone signs in (PLAYLISTER_PASSWORD)
```

`compose.yaml` won't start without `PLAYLISTER_PASSWORD`. Note that `.env` is also read when you
run Playlister without Docker (`npm run dev`) in the same folder: there, too, it then asks for the
password.

## With plain `docker run`

```sh
docker build -t playlister .
mkdir -p data
docker run -d --name playlister --restart unless-stopped \
  -p 4173:4173 \
  -e PLAYLISTER_PASSWORD='choose-a-good-one' \
  -v "$PWD/data:/data" \
  -v /mnt/media/music:/music:ro \
  playlister
```

Leave `yt-dlp` out of the image (it brings Python along; about 440 MB without it) with
`docker build --build-arg YTDLP=false -t playlister .`.

## Settings

Set in `.env` (Compose reads it) or with `-e`:

| Variable | What it does |
| --- | --- |
| `PLAYLISTER_PASSWORD` | Everyone signs in with it. Needed to use Playlister from anywhere but the container itself. Set this way, it can't be changed in Settings. |
| `MUSIC_DIR` | Compose only: the folder on the machine that becomes `/music` (default `~/Music`). |
| `ALLOWED_HOSTS` | Names you'll open it by, other than IP addresses, comma-separated: `nas.tail1234.ts.net,music.example.com`. Others are refused. |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | A Spotify developer app (optional; can also be set in Settings). See [Spotify](spotify.md). |
| `PLAYLISTER_OPEN=1` | No password, every address may use it. Only for a network you fully trust: the file picker can list any folder the container can read. |

Set by the image, and best left alone: `DATA_DIR=/data`, `MUSIC_DIR=/music` (inside the container),
`HOST=0.0.0.0`. The port inside is 4173; publish it as any port you like (`-p 8080:4173`).

## Folders

- **`/data`**: your library: `tracks.csv` and the other tables, `plays.csv`, `inbox.csv`,
  `settings.json` (with your Spotify key, if you add one), `backups/`, caches, and copies of files
  from a network music folder. [Everything in it](data-and-privacy.md#where-everything-is-stored).

  It must be **writable by uid 1000**, the user Playlister runs as. Create it yourself before the
  first start (`mkdir -p data`): a folder Docker creates belongs to root, and nothing can be saved
  in it (the log then says `Can't write to /data`). To fix one, `sudo chown -R 1000:1000 data`. Or
  run as your own user: `user: "1001:1001"` in `compose.yaml` (`--user 1001:1001` with
  `docker run`), with your `id -u` and `id -g`.

- **`/music`**: the folder holding your `Artist/Album` folders, mounted read-only (Playlister
  never changes your music). A new library's *Local music folder* is `/music` already.

- **Files you pick** (a Spotify export, your listening history): the file picker shows the
  container's folders, so put the file in `data/` (it's at `/data` inside), or mount another
  folder too, such as `- ~/Downloads:/downloads:ro`.

## Bringing your library along

Either:

- **A backup** (simplest): on the old Playlister, *Settings → Download backup*; on the new one,
  *Restore a backup* on the first screen (or *Settings → Restore from backup…*). Then set
  *Settings → Local music folder* to `/music`.
- **The data folder**: stop the old Playlister, copy its `data/` folder to the new machine's
  `data/`, and make it writable by uid 1000 (see above). Its *Local music folder* setting still
  points at the old path: either change it to `/music` in Settings, or mount your music at that
  same path so nothing needs changing (if it was `/home/you/Music`:
  `- /home/you/Music:/home/you/Music:ro`).
- **On the same computer** you've been using Playlister on, nothing needs copying: `compose.yaml`
  mounts the project's own `data/` folder, so the container opens your library as it is. Stop
  `npm run dev` / `npm start` first (two Playlisters saving to one folder at once can lose
  changes), and mount your music at the path your *Local music folder* setting already has (as
  above), so it keeps working without Docker too.

Tracks' local files are stored relative to the music folder, so they're found again either way.

## Opening it from other devices

- **On your network, or over Tailscale:** `http://<IP address>:4173` works as it is. Opening it by
  a name (`nas.local`, a Tailscale MagicDNS name) needs that name in `ALLOWED_HOSTS`: all of them
  on one line, comma-separated (`ALLOWED_HOSTS=quark.tail1234.ts.net,quark` for both the full
  MagicDNS name and the short one). Note that a port Docker publishes usually gets past the
  machine's firewall (ufw, firewalld): everyone on your network can reach the sign-in page.
- **Only over Tailscale:** publish the port on the Tailscale address only:
  `ports: ["100.101.102.103:4173:4173"]` (that machine's Tailscale IP).
- **Over Tailscale, with `https://`** (needed for full Spotify tracks on your phone and other
  devices): `sudo tailscale serve --bg 4173` on that machine, then
  `https://<machine>.<tailnet>.ts.net`, with that name in `ALLOWED_HOSTS`. It reaches the port on
  the machine itself, so `ports: ["127.0.0.1:4173:4173"]` keeps it off the network otherwise. More
  in [From your phone](#from-your-phone-with-playlister-on-your-computer).
- **On the internet:** put it behind HTTPS, so your password isn't sent in the clear. With
  [Caddy](https://caddyserver.com/), which gets the certificate by itself:

  ```
  music.example.com {
      reverse_proxy 127.0.0.1:4173
  }
  ```

  with `ports: ["127.0.0.1:4173:4173"]` (only Caddy reaches it) and
  `ALLOWED_HOSTS=music.example.com`. Requests through a proxy always need the password, and the
  session cookie is marked Secure there.

Signing in lasts 30 days per browser. [Security details](data-and-privacy.md#security).

## Spotify

- **The API key** works as usual: Settings, or the environment variables above.
- **Connecting your Spotify account** (for *Add what you're playing* and the
  [inbox](user-guide.md#home-and-the-inbox)) needs Playlister open at `http://127.0.0.1:4173`: Spotify
  only sends you back there. From another computer, do it once through an SSH tunnel:

  ```sh
  ssh -L 4173:127.0.0.1:4173 you@that-machine   # then open http://127.0.0.1:4173 and sign in
  ```

  and add `http://127.0.0.1:4173/` as a Redirect URI in your Spotify app. After that, the
  connection is kept in `data/settings.json`; open Playlister any way you like.
- **Playing** Spotify tracks happens in your browser, so it's the same as anywhere, with one
  catch: full tracks through your account need the page opened with `https://` (Caddy or
  `tailscale serve`, above), or at `localhost` on the machine itself. Over plain `http://` from
  another device, Spotify gives previews.

## Updating, logs and backups

```sh
git pull                          # (or copy the folder over again, as in "Before you start")
docker compose up -d --build      # rebuilds and restarts; data/ is untouched
docker compose logs -f            # what it's doing
docker compose up -d              # after changing .env (a restart alone keeps the old settings)
```

Back up the `data/` folder (copy it while Playlister is stopped), or use *Settings → Download
backup*. Playlister also saves a backup in `data/backups/` before anything big (an import, a
restore, *Start over*).

## Without Docker

Run with `npm run dev` or `npm start`, Playlister only answers the computer it runs on: it listens
there alone (`127.0.0.1`), and other devices need a password anyway.

### From your phone, with Playlister on your computer

To open `npm run dev` (or `npm start`) from your phone, on your network or over Tailscale:

1. **A password:** *Settings → Password*, on the computer itself (or `PLAYLISTER_PASSWORD` in
   `.env`, which then can't be changed in Settings).
2. **An address your phone can open.** Over Tailscale, give it an `https://` one (the best way;
   full Spotify tracks on the phone need it, see below); otherwise, plain `http://`.

   **`https://` over Tailscale:** on the computer,

   ```sh
   sudo tailscale serve --bg 5173        # 4173 for npm start
   ```

   Tailscale then answers at `https://<computer>.<tailnet>.ts.net` (`tailscale serve status` shows
   it) with a real certificate, and passes everything on to Playlister on the computer itself: no
   `HOST`, no firewall rule. Put that name in `ALLOWED_HOSTS` in `.env`. The first time, Tailscale
   may ask you to turn on HTTPS for your tailnet (in its admin console, *DNS → HTTPS
   Certificates*; the computer's name then shows in public certificate logs). It stays on across
   restarts; `sudo tailscale serve reset` turns it off. (`sudo tailscale set --operator=$USER`
   once lets you run `tailscale serve` without `sudo`.)

   **Plain `http://`:** `HOST=0.0.0.0` in `.env`, in the project folder (Vite restarts by itself
   when `.env` changes: the page on the computer reloads; what was playing waits where it was).
   The firewall must let the port in: 5173 for `npm run dev`, 4173 for `npm start`. With ufw, over
   Tailscale only: `sudo ufw allow in on tailscale0 to any port 5173 proto tcp`. The address is
   `http://<the computer's address>:5173`: its Tailscale IP (`tailscale ip -4`), or a name in
   `ALLOWED_HOSTS` (one line, comma-separated: see
   [Opening it from other devices](#opening-it-from-other-devices)).
3. **Open it** on the phone and sign in with the password. Coming through `tailscale serve` counts
   as another device: the password is always asked for.

**Full Spotify tracks on the phone need `https://`.** Spotify's tracks are copy-protected, and
browsers only allow that on `https://` pages (and on the computer itself, at `localhost`). Opened
with `http://`, the phone gets Spotify's previews, and *Settings → Playback* says why.

**One library, one Playlister:** don't run two at once on the same `data/` folder (Docker and
`npm run dev`, say): both would write its files, and both would do the background work (copies,
the Spotify inbox). Stop one first, or give the other a copy of the library (`DATA_DIR`).

### As a service

Any machine with Node.js 20.19+ can run it as a service. From the project folder:

```sh
npm install
printf 'HOST=0.0.0.0\nPLAYLISTER_PASSWORD=choose-a-good-one\nMUSIC_DIR=/mnt/media/music\n' >> .env
npm start                          # builds, then serves on port 4173
```

As a systemd service (`/etc/systemd/system/playlister.service`):

```ini
[Unit]
Description=Playlister
After=network-online.target

[Service]
User=music
WorkingDirectory=/opt/playlister
ExecStart=/usr/bin/npm start
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

`sudo systemctl enable --now playlister`. Playlister reads `.env` from its folder by itself.

## Publishing an image (optional)

Not needed to run Playlister yourself: every machine above builds its own image from the project
folder in a couple of minutes. A published image (on Docker Hub, or GitHub's registry, ghcr.io)
is worth it if other people will run Playlister, or to install it where there's no copy of the
code (a NAS's container app pulling an image by name). If you ever do:

- **The image holds all of the code** (in `/app`): publishing it publishes the code. Nothing of
  yours is in it (see [Before you start](#before-you-start)). Add a license first (MIT, say), or
  others can't legally use it.
- **Build it for both kinds of processor**, or it only runs on machines like the one it was built
  on (most NASes and every Raspberry Pi are ARM):

  ```sh
  docker login
  docker buildx build --platform linux/amd64,linux/arm64 \
    -t <account>/playlister:1.0.0 -t <account>/playlister:latest --push .
  ```

- **Rebuild it now and then**: for security fixes in its Node base, and for `yt-dlp`, which
  YouTube's changes break every few months. A GitHub Actions workflow
  (`docker/build-push-action`) can do it on every tagged release, so it never goes stale.
- **In `compose.yaml`**, people then use `image: <account>/playlister:latest` instead of `build: .`,
  and update with `docker compose pull && docker compose up -d`.

## Troubleshooting

| You see | What to do |
| --- | --- |
| `required variable PLAYLISTER_PASSWORD is missing a value` (Compose) | Put `PLAYLISTER_PASSWORD=…` in `.env` next to `compose.yaml`. |
| `Playlister only answers this computer until it has a password` | It has no password: set `PLAYLISTER_PASSWORD` and restart. |
| `Can't write to /data`, or `Playlister can't write to its data folder` | `sudo chown -R 1000:1000 data` (or run as your own user, see [Folders](#folders)). |
| `Blocked request. This host ("…") is not allowed.` | Add that name to `ALLOWED_HOSTS` in `.env` (not `vite.config.js`), then `docker compose up -d`. Already there? `ALLOWED_HOSTS` is probably in `.env` twice, and only the last line counts: put every name on one line, comma-separated. |
| Another device can't reach it at all, with `npm run dev` or `npm start` | It listens on this computer only: `HOST=0.0.0.0` in `.env`, a password, and the port let through the firewall, or `tailscale serve` (see [From your phone](#from-your-phone-with-playlister-on-your-computer)). |
| Spotify plays 30-second previews on your phone, though your account is connected (with Premium) | The phone opens Playlister with `http://`: full tracks need `https://` (`tailscale serve`, see [From your phone](#from-your-phone-with-playlister-on-your-computer)). *Settings → Playback → Spotify in this browser* says so. |
| Local files show as not found | *Settings → Local music folder* points at a path that isn't in the container: set it to `/music`, or mount the music at that path. |
| Spotify says the redirect URI is invalid, or connecting goes nowhere | Connect through the SSH tunnel, at `http://127.0.0.1:4173` (see [Spotify](#spotify)). |
| Forgot the password | Change `PLAYLISTER_PASSWORD` and `docker compose up -d`. (A password set in Settings: remove `password` from `data/settings.json` and restart.) |
| `docker compose ps` says `unhealthy` | `docker compose logs` says why. |
