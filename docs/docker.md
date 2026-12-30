# Running Playlister in Docker

Playlister isn't a static site: the page needs its server, which keeps your library, plays your
local files and does the lookups on Spotify, YouTube, Bandcamp and SoundCloud. The included `Dockerfile` runs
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
- [A home lab with Tailscale](#a-home-lab-with-tailscale)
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
DOCKER_MUSIC_DIR=/mnt/media/music
EOF
docker compose up -d --build
```

Then open `http://<that machine>:4173` and sign in. The first time, Playlister asks how to begin
(a Spotify export, an empty library, or a backup), as it does anywhere.

`docker compose ps` should show it as `(healthy)` after half a minute; `docker compose logs -f`
shows what it's doing, starting with:

```
  ♪ Playlister
    Library data: data  (next to compose.yaml; in this container: /data)
    Local music:  /mnt/media/music  (in this container: /music)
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
  -e PLAYLISTER_HOST_MUSIC=/mnt/media/music -e PLAYLISTER_HOST_DATA="$PWD/data" \
  playlister
```

The two `PLAYLISTER_HOST_` lines tell Playlister what those folders are on this machine, so it shows
them that way (see [Folders](#folders)). Without them it shows `/music` and `/data`, and works the
same.

Leave `yt-dlp` out of the image (it brings Python along; about 440 MB without it) with
`docker build --build-arg YTDLP=false -t playlister .`.

## Settings

`.env` holds only the server's own setup: what Playlister needs before it starts, and what belongs to
this machine. Everything else (the music folder, the Spotify key, the play order…) is set in
Playlister itself, **Settings**, and kept in the data folder, so a [backup](data-and-privacy.md#backups)
carries it. Nothing is set in both places.

Set in `.env` (Compose reads it) or with `-e`:

| Variable | What it does |
| --- | --- |
| `PLAYLISTER_PASSWORD` | Everyone signs in with it. Needed to use Playlister from anywhere but the container itself. Settings → Password shows it's set here, and can't change it. |
| `DOCKER_MUSIC_DIR` | The folder on this machine with your music (Artist/Album folders), mounted in the container as `/music` (default `~/Music`). Playlister shows it by this path, not `/music`: see [Folders](#folders). |
| `DOCKER_FILES_DIR` | A folder on this machine to pick files from (a Spotify export, a backup), mounted read-only as `/files` (default `~/Downloads`; `~` for your whole home folder). The file picker starts there, and shows it by this path. |
| `ALLOWED_HOSTS` | Names you'll open it by, other than IP addresses, comma-separated: `nas.tail1234.ts.net,music.example.com`. Others are refused. |
| `PLAYLISTER_BIND=127.0.0.1` | Only this machine can connect: for when you reach Playlister through a proxy on it (`tailscale serve`, a reverse proxy) and never by `http://<machine>:4173`. Keeps it, and its sign-in over plain http, off your network. Unset: every address of the machine, as before. |
| `PLAYLISTER_OPEN=1` | No password, every address may use it. Only for a network you fully trust: the file picker can list any folder the container can read. |

Set by the image, and best left alone: `DATA_DIR=/data`, `HOST=0.0.0.0`, `PLAYLISTER_MUSIC_MOUNT=/music`
(where the image mounts your music), and `UV_THREADPOOL_SIZE=16` (more threads for file work, so a
slow network share doesn't hold up everything else). Set by `compose.yaml`, from the above:
`PLAYLISTER_HOST_MUSIC` (the `DOCKER_MUSIC_DIR` folder), `PLAYLISTER_HOST_DATA` (`data`, next to
`compose.yaml`), `PLAYLISTER_HOST_FILES` (the `DOCKER_FILES_DIR` folder) and `PLAYLISTER_HOST_HOME` (your home folder, for a `~` in them): what `/music` and
`/data` are on this machine, so paths show as you know them. The port inside is 4173, as with `npm run dev`; publish it as any port you like
(`-p 8080:4173`; connecting your Spotify account then needs `http://127.0.0.1:8080/` among your
Spotify app's Redirect URIs too).

## Folders

Inside the container, your music is at `/music`, the library at `/data`, and a folder to pick files
from (your Downloads) at `/files`. Playlister shows them as
they are on this machine (Settings, the sidebar, Stats, the file picker, the log), because those are
the paths you know: `/mnt/media/music`, not `/music`. A path you type or paste, a file's or a
folder's, works either way.

- **`/data`**: your library: `tracks.csv` and the other tables, `plays.csv`, `inbox.csv`,
  `settings.json` (with your Spotify key, if you add one), `backups/`, caches, and copies of files
  from a network music folder. [Everything in it](data-and-privacy.md#where-everything-is-stored).

  It must be **writable by uid 1000**, the user Playlister runs as. Create it yourself before the
  first start (`mkdir -p data`): a folder Docker creates belongs to root, and nothing can be saved
  in it (the log then says `Can't write to /data`). To fix one, `sudo chown -R 1000:1000 data`. Or
  run as your own user: `user: "1001:1001"` in `compose.yaml` (`--user 1001:1001` with
  `docker run`), with your `id -u` and `id -g`.

- **`/files`**: your Downloads (`DOCKER_FILES_DIR` in `.env` for another folder), read-only: where the
  file picker starts when you choose a Spotify export. The container sees nothing else of this
  machine, so an export kept anywhere else isn't there to pick: move it into that folder, or use
  **Upload from this device** in the picker (which also takes one from your phone, or another
  computer). An uploaded file is kept in `/data/.cache/uploads` for a day.

- **`/music`**: the folder holding your `Artist/Album` folders (`DOCKER_MUSIC_DIR` in `.env`),
  mounted read-only (Playlister never changes your music). It's all of your music the container can
  see: *Settings → Local music folder* is that folder (it is already, in a new library) or a folder
  in it, and says so. To use another, change `DOCKER_MUSIC_DIR`, then `docker compose up -d`.

  The setting is saved as the path on this machine, so the same library works without Docker too.
  A library whose *Local music folder* isn't in the container at all (a backup from another
  computer, or a `DOCKER_MUSIC_DIR` that changed since) plays your music from `DOCKER_MUSIC_DIR`
  instead: the setting stays as it is, and Settings and the log say which is used
  (`Local music:  /mnt/media/music  (in this container: /music)  (Settings has /home/me/Music, not
  in this container: your music here)`). Tracks' local files are saved relative to the music folder,
  so they're found in both. (Not when the folder is empty, which the log warns about.)

- **Files you pick** (a Spotify export, your listening history): the file picker can only see the
  container's folders: your music, and the library (it starts in `data/`). Put the file in `data/`,
  or mount another folder too, such as `- ~/Downloads:/downloads:ro` (that one shows as
  `/downloads`).

## Bringing your library along

Either:

- **A backup** (simplest): on the old Playlister, *Settings → Download backup* (with *Include
  credentials* on, to bring your Spotify key and sign-in along); on the new one, *Restore a
  backup* on the first screen (or *Settings → Restore from backup…*). Everything comes back as it
  was: the library, play history, every setting and that browser's preferences. When the old music
  folder's path isn't there in the container, your music (`DOCKER_MUSIC_DIR`) plays instead, by itself.
  (What a backup holds: [Your data and privacy](data-and-privacy.md#backups).)
- **The data folder**: stop the old Playlister, copy its `data/` folder to the new machine's
  `data/`, and make it writable by uid 1000 (see above). Its *Local music folder* setting still
  points at the old path, which isn't in the container: your music (`DOCKER_MUSIC_DIR`) plays
  instead.
- **On the same computer** you've been using Playlister on, nothing needs copying: `compose.yaml`
  mounts the project's own `data/` folder, so the container opens your library as it is. Stop
  `npm run dev` / `npm start` first (two Playlisters saving to one folder at once can lose
  changes). The *Local music folder* setting can stay as it is: when it's the folder
  `DOCKER_MUSIC_DIR` names (or one in it), the container uses it as it is, and otherwise plays your
  music from `DOCKER_MUSIC_DIR`, so the same library works with and without Docker, with nothing to
  change when you switch.

Tracks' local files are stored relative to the music folder, so they're found again either way.

## Opening it from other devices

- **On your network, or over Tailscale:** `http://<IP address>:4173` works as it is. Opening it by
  a name (`nas.local`, a Tailscale MagicDNS name) needs that name in `ALLOWED_HOSTS`: all of them
  on one line, comma-separated (`ALLOWED_HOSTS=quark.tail1234.ts.net,quark` for both the full
  MagicDNS name and the short one). Note that a port Docker publishes usually gets past the
  machine's firewall (ufw, firewalld): everyone on your network can reach the sign-in page.
- **Only over Tailscale:** publish the port on the Tailscale address only:
  `ports: ["100.101.102.103:4173:4173"]` (that machine's Tailscale IP).
- **Over Tailscale, with `https://`** (the best way, and needed for full Spotify tracks on your
  phone): `sudo tailscale serve --bg 4173` on that machine, then open
  `https://<machine>.<tailnet>.ts.net`, its full MagicDNS name. Step by step in
  [A home lab with Tailscale](#a-home-lab-with-tailscale).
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

## A home lab with Tailscale

Playlister on a machine at home (your desktop, a home server, a NAS), and your phone anywhere,
over [Tailscale](https://tailscale.com/): private to your own devices, and with `https://`, which
**full Spotify tracks on your phone need** (Spotify's tracks are copy-protected, and browsers only
allow that on `https://` pages). It works the same with Docker, `npm start` and `npm run dev`:
all three serve on port 4173.

**Before you start:** Tailscale on that machine and on your phone, signed in to the same tailnet;
**MagicDNS** on (it is, unless you turned it off); **HTTPS certificates** turned on, in the
Tailscale admin console under *DNS → HTTPS Certificates* (`tailscale serve` gives you the link if
they aren't); and a password for Playlister (`PLAYLISTER_PASSWORD`, or *Settings → Password*).

1. **Run Playlister** on the machine, as above or with `npm run dev`.
2. **Give it an `https://` address**, on the machine:

   ```sh
   sudo tailscale serve --bg 4173        # Playlister's port, however you run it
   ```

   It prints the address: `https://<machine>.<tailnet>.ts.net/` (say
   `https://quark.tail1234.ts.net/`), the machine's **full MagicDNS name**, with a real
   certificate. Tailscale passes what comes in there on to Playlister on the machine itself. It
   stays on across restarts; `tailscale serve status` shows it, and `sudo tailscale serve reset`
   turns it off. (`sudo tailscale set --operator=$USER` once lets you run it without `sudo`.)
3. **Let Playlister answer to that name:** `ALLOWED_HOSTS=quark.tail1234.ts.net` in `.env` (more
   names on the same line, comma-separated). Then `docker compose up -d`; `npm run dev` restarts
   by itself.
4. **On your phone, open that full name:** `https://quark.tail1234.ts.net`, and sign in. Exactly
   that address:
   - **not the Tailscale IP** (`https://100.x.y.z`) **or the short name** (`https://quark`): the
     certificate is for the full MagicDNS name only, so the browser warns, or nothing answers;
   - **not `http://…:4173`**: that's plain HTTP, where Spotify only plays previews.

   To open it like an app, add it to the home screen (Chrome: ⋮ → *Add to Home screen*).
5. **Connect your Spotify account**, once, if you haven't (for full tracks and the
   [inbox](user-guide.md#home-and-the-inbox)): on the machine itself, at `http://127.0.0.1:4173`,
   since Spotify only sends you back there; for a machine without a screen, see
   [Spotify](#spotify). Then on your phone, *Settings → Playback → Spotify in this browser* should
   say *Full tracks, through your Spotify account* (with Premium).
6. **Optionally, close the other ways in.** `tailscale serve` reaches Playlister on the machine
   itself, so Playlister needn't listen on the network: leave `HOST=0.0.0.0` out of `.env` (with
   npm), or publish the port on the machine only (Docker: `ports: ["127.0.0.1:4173:4173"]`), and
   remove any firewall rule for the port. The `https://` address is then the only way in from
   other devices.

**The `.env` for this setup** (in the project folder; `.gitignore` keeps it out of Git), on a
desktop with a phone over Tailscale:

```sh
PLAYLISTER_PASSWORD=choose-a-good-one        # everyone signs in with it (other devices can't get in without one)
ALLOWED_HOSTS=quark.tail1234.ts.net,quark    # the full MagicDNS name (and the short one, for http://quark:4173)
DOCKER_MUSIC_DIR=/mnt/data/Music             # Docker: your music (the container mounts it)
HOST=0.0.0.0                                 # npm run dev only, for plain http:// by address or name (tailscale serve doesn't need it)
```

That's all `.env` holds: the server's own setup. The rest is set in Playlister, in **Settings**,
and kept in `data/` (so a backup carries it): the music folder (`/mnt/data/Music` here, the same
with and without Docker), the Spotify API key and your Spotify account's connection, the play
order, and so on. Every variable is in
[Settings](#settings) and [Configuration](data-and-privacy.md#configuration).

**Other services on the same machine** can share its MagicDNS name, on other HTTPS ports:

```sh
sudo tailscale serve --bg 4173                 # Playlister: https://quark.tail1234.ts.net
sudo tailscale serve --bg --https=8443 3000    # something else: https://quark.tail1234.ts.net:8443
```

Only one of them can have the address without a port (443, HTTPS's own); the certificate covers
the name on every port. `tailscale serve status` lists them, and `sudo tailscale serve --https=8443
off` removes one (`reset` removes them all). Serving under a path instead (`--set-path /app`) only
works for apps made to live under a path: Playlister isn't, so give it a port of its own (or 443).

Requests through `tailscale serve` always need the password, as from any other device.
`tailscale serve` only answers devices in your tailnet (putting it on the internet would be
`tailscale funnel`, which Playlister doesn't need). With HTTPS
certificates on, the machine's MagicDNS name appears in public certificate logs (Certificate
Transparency); nothing else about it does.

| You see | What to do |
| --- | --- |
| The address doesn't open at all on the phone | Tailscale isn't connected on the phone, or it isn't using Tailscale's DNS (the Tailscale app's *Use Tailscale DNS* setting): the MagicDNS name only works with it. |
| A certificate warning ("Your connection is not private") | You opened the IP or the short name: open the full MagicDNS name (`tailscale serve status` shows it). |
| `Blocked request. This host ("…") is not allowed.` | Put that name in `ALLOWED_HOSTS`, on one line (see step 3). |
| `tailscale serve` says HTTPS isn't enabled, or `Access denied` | Turn on HTTPS certificates in the admin console (it gives the link); run it with `sudo`. |
| The first visit takes a few seconds | Tailscale gets the certificate then; after that it's quick. |
| Spotify still plays 30-second previews on the phone | The phone has the `http://` address open (*Settings → Playback* says so), or the account was connected before Playlister could play full tracks (*Settings → Spotify API → Connect again*, on the machine), or the account isn't Premium. |

## Spotify

- **The API key** works as usual: set it in Settings (it's kept in the data folder).
- **Connecting your Spotify account** (for *Add what you're playing* and the
  [inbox](user-guide.md#home-and-the-inbox)) needs Playlister open at `http://127.0.0.1:4173`: Spotify
  only sends you back there. From another computer, do it once through an SSH tunnel:

  ```sh
  ssh -L 4173:127.0.0.1:4173 you@that-machine   # then open http://127.0.0.1:4173 and sign in
  ```

  `http://127.0.0.1:4173/` must be a Redirect URI in your Spotify app (it is if you followed
  [the steps](spotify.md#the-spotify-api-key); a different port in the address needs its own). After that, the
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

   **`https://` over Tailscale:** `sudo tailscale serve --bg 4173` on the computer, the computer's full MagicDNS name in `ALLOWED_HOSTS`, and on the phone,
   `https://<computer>.<tailnet>.ts.net`: no `HOST`, no firewall rule. Step by step in
   [A home lab with Tailscale](#a-home-lab-with-tailscale).

   **Plain `http://`:** `HOST=0.0.0.0` in `.env`, in the project folder (Vite restarts by itself
   when `.env` changes: the page on the computer reloads; what was playing waits where it was).
   The firewall must let the port in (4173). With ufw, over
   Tailscale only: `sudo ufw allow in on tailscale0 to any port 4173 proto tcp`. The address is
   `http://<the computer's address>:4173`: its Tailscale IP (`tailscale ip -4`), or a name in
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
printf 'HOST=0.0.0.0\nPLAYLISTER_PASSWORD=choose-a-good-one\n' >> .env
npm start                          # builds, then serves on port 4173 (choose the music folder in Settings)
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
| Spotify plays 30-second previews on your phone, though your account is connected (with Premium) | The phone opens Playlister with `http://`: full tracks need `https://` (`tailscale serve` and the full MagicDNS name: see [A home lab with Tailscale](#a-home-lab-with-tailscale)). *Settings → Playback → Spotify in this browser* says so. |
| Local files show as not found | `DOCKER_MUSIC_DIR` in `.env` isn't your music folder (the log's `Local music:` line shows what's used, and warns when it's empty): set it, then `docker compose up -d`. |
| The log says `MUSIC_DIR` (or `SPOTIFY_CLIENT_ID`) `in .env isn't used any more` | From an older Playlister: Docker's music folder is now `DOCKER_MUSIC_DIR` (rename it, then `docker compose up -d`: until then the container's music is `~/Music`), and the Spotify key is set in *Settings → Spotify API* (enter it there once, then remove the lines). |
| Spotify says the redirect URI is invalid, or connecting goes nowhere | Open Playlister at `http://127.0.0.1:4173` (from another computer, through the SSH tunnel: see [Spotify](#spotify)), and check that `http://127.0.0.1:4173/` is among your Spotify app's Redirect URIs. Playlister used to run `npm run dev` on 5173: a Spotify app set up then has `http://127.0.0.1:5173/` and needs the 4173 one added. |
| Forgot the password | Change `PLAYLISTER_PASSWORD` and `docker compose up -d`. (A password set in Settings: remove `password` from `data/settings.json` and restart.) |
| `docker compose ps` says `unhealthy` | `docker compose logs` says why. |
