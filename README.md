# Playlister

**Your playlists, playable from wherever the music actually is.**

Playlister is a playlist manager that sits on top of the services you already use. A track in a
Playlister playlist can link to **Spotify, YouTube, Bandcamp, SoundCloud and a file on your own computer**, all
at once, and you choose where it plays from. One playlist can mix all of them.

It runs on your computer, keeps your library in plain CSV files, and plays everything through each
service's own player (or straight from your disk).

![A playlist in Playlister: each track shows its Spotify, YouTube, Bandcamp and local-file sources; the player has Versions beside the playing track, and its seek bar has opened into the track's waveform](docs/images/playlist.webp)

## Who it's for

Playlister is for people who **know exactly what they want to listen to**: you have your
playlists, built up over years, and you want to play them, all of them, every track, wherever each
one happens to live. It isn't for discovering new music. There are no recommendations, no charts,
no radio. It's the one place that **unifies all your music**: what's on Spotify, what's only on
YouTube, Bandcamp or SoundCloud, and what's in your own folders.

## An extension, not a replacement

Playlister isn't meant to replace Spotify or any other streaming service, and it isn't one: it
hosts no music and plays nothing those services don't already offer you. It's meant to **extend
them**, because every service has gaps:

- **Tracks that aren't on Spotify.** Songs pulled for licensing, albums not released in your
  country, live sets, demos, bootlegs, Bandcamp-only artists, the rip of a long-out-of-print record
  you own. Spotify playlists simply can't hold them; a Playlister playlist can, next to the
  Spotify tracks.
- **Music that's on YouTube but not on YouTube Music**, or only as a fan upload, a live video or a
  full-album video. Link the video to the track and it plays in the same playlist as everything
  else.
- **Files you own.** Your music folder (on this computer or a network share) plays right in the
  page, with its covers and tags.
- **Choosing the streaming service.** This is the key idea: a track isn't "a Spotify track" or "a
  YouTube video", it's *the song*, with every place it can be played. Playlister plays the first
  source that works (Spotify, YouTube, Bandcamp, SoundCloud, your file) and falls back to the next when one
  doesn't (pulled from Spotify, not playable in your country, a missing file). You can pick a
  source for any track, and if Spotify only gives you previews (no Premium), Playlister notices and
  plays the full versions from elsewhere first.
- **Not being locked in.** Your playlists live in files you can read and edit, and they can be
  sent on to Spotify, Apple Music, YouTube Music, Tidal, Deezer and others through
  [TuneMyMusic](docs/user-guide.md#moving-playlists-to-another-service-tunemymusic).

Keep using your services for what they're good at: discovering new music, listening on the go,
your subscription's audio quality. Playlister is where the playlists you already have can hold
*everything*, and play it.

### What it isn't

- **Not a streaming service or a downloader.** It doesn't host, rip or download audio. Spotify plays
  through its official players (its embedded player, or its Web Playback SDK through your own
  account), YouTube and SoundCloud in their embedded players, Bandcamp streams come from Bandcamp, and
  only your own files are served from your disk.
- **Not a way around anyone's rules.** Each service's terms still apply: Spotify plays full tracks
  only with Premium (otherwise previews; [where Premium is needed](docs/spotify.md#where-you-need-spotify-premium)), YouTube may show its ads, Bandcamp artists decide what can
  be streamed, and SoundCloud Go+ tracks play 30-second previews. Playlister doesn't block ads or
  unlock anything.
- **Not a cloud app.** There's no account and no server of ours: your library stays on your
  computer. The services it talks to, and what it sends them, are listed in
  [Your data and privacy](docs/data-and-privacy.md#what-leaves-your-computer).

## What you can do with it

- **Start from your Spotify export**: every playlist and track, in one go (or start empty, or from
  a backup).
- **Give tracks more places to play**: link local files (matched for you), find tracks on YouTube or
  Bandcamp without leaving the page, paste SoundCloud links (or add whole sets), and let Playlister
  link the obvious ones by itself, quietly, when you open a playlist. If you like, tracks that play
  from one source only get a YouTube backup, a few a day.
- **Keep your links working**: when one stops (a video taken down, a Bandcamp page gone, a file
  renamed), Playlister notices, finds a replacement where it can, and lists what happened on Home.
  It checks links as you play, a few in the background, and a whole playlist when you ask.
- **Find other versions of a song**: live, acoustic, demos, alternate takes, remixes and remasters,
  from your music folder, Spotify, Bandcamp and YouTube. Hear them right there, and add any to the
  playlist next to the original.
- **Organize** with folders, drag and drop, multi-select, fuzzy search, a Spotify-style queue,
  covers and lengths for everything. Every artist and album name opens its page in your library.
- **Play** from any source, in the order you choose (say local files first), with automatic
  fallback, media keys and a queue that works across services. The seek bar opens into the track's
  waveform, and a reload brings the player back where you left off.
- **Use it on your phone** like a music app: tap to play, swipe a track to queue it, swipe the mini
  player for the next track (or drag its dot to seek), a full-screen player (swipe its cover for the
  next track), a swipe for the sidebar, press and hold for options in menus that slide up from the
  bottom, drag tracks into a new order (run it on a server with a password to reach it from
  anywhere).
- **Start at Home**: this week's listening, the playlists you played lately, and an inbox: add
  tracks to a Spotify playlist named *Playlister* from anywhere, and Playlister suggests which of
  your playlists each fits (by artist, then genre) for you to confirm, one by one or several at
  once.
- **See your stats**: what you listen to most (tracks, artists, albums, playlists) over a week, a
  month, a year or all time, when and from where you listen, and what's in your library and on disk.
  Optionally add your Spotify listening history, back to when you joined.
- **Sync with Spotify**, both ways: your Spotify playlists (or all of them) stay the same here and
  on Spotify, tracks you add or remove on either side follow on the other, and tracks Spotify
  doesn't have stay here in the same playlists. Paused, with the reason, when Spotify misbehaves.
- **Share a playlist** with people who don't have Playlister, as a web page of its own: the tracks
  play right in it (YouTube, SoundCloud, Spotify) and link to where they're online, tracks that
  aren't online get links looked for, and it follows the playlist as you change it. It goes to a
  bucket of yours (S3, R2, B2, MinIO…), or download it as one file.
- **Keep it** with full backups, imports of newer Spotify exports that only add, and exports to
  other services.

## A look around

*The screenshots show a made-up library: the artists, albums and covers are invented.*

**Home:** tracks waiting in your Spotify inbox, this week's listening, and the playlists you played
lately.

![Home: six tracks from Spotify waiting to be put into playlists; this week's listening time, plays, most played artist and days in a row; and the playlists played lately](docs/images/home.webp)

**The inbox:** each track you added on Spotify comes with a suggested playlist, and why. Change any,
or tick several and put them into one playlist together.

![The inbox window: each track with its suggested playlist and the reason for it, all six ticked, with "Put these 6 into…" and "Leave them out" above the list](docs/images/inbox.webp)

**Stats:** how much you listen, and what you listen to most.

![Stats for the past month: the listening figures, listening time per day, and the top tracks and artists](docs/images/stats.webp)

**Other versions:** live, acoustic, demos, alternate takes, remixes and remasters of the song that's
playing, from every source at once. Click one to hear it; + adds it to the playlist, after the song.

![The Other versions window for "Midnight Overpass": what each source found, a tab for each kind, the versions grouped into boxes (acoustic, demos, alternate takes…), and a live recording playing in the preview](docs/images/versions.webp)

**Broken links:** links that stopped working, what replaced them and how, and what still has no
replacement, with a way to find one.

![Home's Broken links: a Bandcamp track no longer streamed with no replacement yet; a removed YouTube video replaced by a search; a renamed file found again in the music folder; a video replaced from another copy of the song](docs/images/broken-links.webp)

**Spotify Sync:** choose your Spotify playlists, or all of them, and they stay the same here and
on Spotify, both ways.

![Sync with Spotify on the welcome screen: four of six playlists ticked, "All 6 of your playlists" above them for sync all, and "Sync 4 playlists"](docs/images/sync-start.webp)

**A shared playlist:** its own web page, for people who don't have Playlister. The tracks play
right in it and link to where they're online; one that's only on your computer says so.

![A shared playlist's page, "Autumn Rain": its tracks with their Spotify, YouTube and Bandcamp links, one marked "Not online", and the player at the bottom playing "Overcast" from YouTube, with a button to play it from Spotify instead](docs/images/share-page.webp)

**On a phone:** tap a track to play it, swipe it to the right to queue it, drag the dot on the mini
player to seek, open the player full screen (swipe its cover for the next track), and find other
versions from there.

<p align="center">
  <img src="docs/images/phone.webp" width="780" alt="On a phone: a playlist with a track halfway through a swipe into the queue and the mini player's seek dot; the full-screen player with the cover, the waveform seek bar, the controls and the versions button; and the Other versions window">
</p>

## Quick start

Playlister isn't a static site: the page needs its server (your library, local files, the lookups
on Spotify, YouTube, Bandcamp and SoundCloud). Run it on your own computer, or on a home server, a NAS or a
small VPS.

### With Docker (recommended)

It runs in the background, starts again with the computer, and your other devices (your phone, on
your network or over [Tailscale](https://tailscale.com/)) can open it from the start: everyone
signs in with the password. From the project folder:

```sh
mkdir -p data                                           # your library (create it yourself)
printf 'PLAYLISTER_PASSWORD=choose-a-good-one\nDOCKER_MUSIC_DIR=/path/to/your/music\n' >> .env
docker compose up -d --build                            # then open http://localhost:4173
```

From another device: `http://<that computer's address>:4173` (a name, such as a Tailscale MagicDNS
name, goes in `ALLOWED_HOSTS`). 
With Tailscale, `tailscale serve` gives it an `https://` address, which full Spotify tracks on your phone need: see
**[A home lab with Tailscale](docs/docker.md#a-home-lab-with-tailscale)**

```shell
sudo tailscale serve reset      # if you already ran the server command before
sudo tailscale serve --bg 4173
```

. **[Running Playlister in Docker](docs/docker.md)** has the rest:
`docker run` without Compose, the settings, folders and permissions, moving your library over,
opening it from other devices (Tailscale, HTTPS with Caddy), connecting your Spotify account,
updating, and troubleshooting.

### With Node.js (to try it, or to work on it)

You need [Node.js](https://nodejs.org/) 20.19 or newer.

```sh
npm install
npm run dev        # then open http://localhost:4173
```

Or build once and serve the optimized version: `npm start` (http://localhost:4173 too: Playlister
uses port 4173 however you run it, Docker included; it's Vite's default for serving the built app). Run this way,
it only answers this computer, until you give it a password and `HOST=0.0.0.0` in `.env`: see
[Without Docker](docs/docker.md#without-docker), which also runs it as a service.

### The first time

You choose how to begin:

- **Sync with Spotify:** choose your Spotify playlists (or all of them) and they stay the same here
  and on Spotify, both ways. Needs Spotify Premium and a Spotify app of your own (the steps are
  shown): see [Spotify Sync](docs/spotify-sync.md).
- **Import from Spotify:** pick your Spotify data download (tick **Then sync** to keep the
  playlists in sync with Spotify from then on, with the greyed-out tracks syncing alone can't bring). Get it at
  [spotify.com → Account → Privacy settings](https://www.spotify.com/account/privacy/) → *Download
  your data* → tick **Account data** → *Request data*. Spotify emails a link (usually within a few
  days). Pick the download, `my_spotify_data.zip`, as it is: no need to unzip it. Or, if you've
  unzipped it, pick `Playlist1.json` from its **Spotify Account Data** folder. It's read once; after
  that your playlists live in Playlister. If the export was split into `Playlist2.json`, … they're
  read too (from the zip, or from the same folder).
- **Start from scratch:** an empty library you fill yourself.
- **Restore a backup** made by Playlister.

Then set your **local music folder** in ⚙ Settings (the folder holding your `Artist/Album/`
folders), if you have one; with Docker it's already set (`DOCKER_MUSIC_DIR`).
Optionally, add a [Spotify API key](docs/spotify.md) to search Spotify and auto-link whole
playlists (it needs a Spotify Premium account: see
[where you need Premium](docs/spotify.md#where-you-need-spotify-premium)).

## Documentation

| Guide | What's in it |
| --- | --- |
| [User guide](docs/user-guide.md) | Home and the inbox; finding, selecting and organizing tracks (artist and album pages); adding them; covers, lengths, the player, other versions of a song and the queue; using it on a phone (its swipes); stats; importing a newer Spotify export; backups; moving playlists to another service; keyboard shortcuts |
| [Sources and playback](docs/sources-and-playback.md) | The core idea: one track, many sources. How each service plays (and its limits), how a source is chosen (and the play order you set), copies of a network music folder, every way of linking tracks (local files, in-page search, quiet linking, backup YouTube links, auto-link), and links that stop working (checked, replaced, listed on Home) |
| [Spotify Sync](docs/spotify-sync.md) | Your playlists the same here and on Spotify, both ways: starting with it, how it syncs, what it does when something's off, turning it on for a library you have, and what it can't do |
| [Sharing a playlist](docs/sharing.md) | A playlist as a web page anyone can open: what's on it, setting up the storage it goes to (Cloudflare R2, Amazon S3, Backblaze B2, MinIO), downloading it instead, what's online and who can see it |
| [Spotify](docs/spotify.md) | Full tracks vs previews, the optional Spotify API key and account connection, and Spotify's rate limits |
| [Running Playlister in Docker](docs/docker.md) | Running it with Docker (the recommended way) on your computer, a server or a NAS, or without Docker as a service: the password, folders, opening it from your phone and other devices, a home lab with Tailscale (`https://` with `tailscale serve`), HTTPS, updating, troubleshooting |
| [Your data and privacy](docs/data-and-privacy.md) | Where everything is stored, the CSV format (hand edits welcome), what leaves your computer, security, configuration |
| [FAQ](docs/faq.md) | "Do I need Premium?", "Does it remove ads?", "Should I cancel Spotify?" and more |
| [Development](docs/development.md) | How it's built, the project layout, how the pieces work together, and how to work on it |
