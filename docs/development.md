# Development

How Playlister is built and how to work on it.

- [Stack](#stack)
- [Running it](#running-it)
- [Project layout](#project-layout)
- [How it fits together](#how-it-fits-together)
- [Keeping it quick](#keeping-it-quick)
- [Ground rules](#ground-rules)
- [Checking your work](#checking-your-work)

## Stack

- **Svelte 5** (runes: `$state`, `$derived`, `$effect`) for the page, built by **Vite 8**.
- **Node ≥ 20.19** for the server side, which runs *inside* Vite: `server/plugin.js` is a Vite
  plugin that mounts the API on both `vite` (dev) and `vite preview`, so one command runs
  everything.
- Two runtime dependencies: `fflate` (backup zips) and `music-metadata` (audio tags and embedded
  covers). Everything else (CSV, matching, the players, HTTP to Spotify/YouTube/Bandcamp/SoundCloud) is in the
  repo.
- No database: the library is a set of CSV files (see [Your data](data-and-privacy.md#the-csv-files)).

## Running it

```sh
npm install
npm run dev      # dev server with hot reload: http://localhost:4173
npm run check    # svelte-check (types and Svelte warnings)
npm run build    # production build
npm start        # build, then serve it: http://localhost:4173
```

Both use port 4173 (`vite.config.js`), as does the Docker image: Vite's default for serving the
built app (`vite preview`), which the dev server uses too instead of its own default, 5173.
Spotify's sign-in returns to `http://127.0.0.1:<port>/`, so one port means one Redirect URI in your
Spotify app. A second copy
beside it takes another port (below).

Changing a file under `server/` restarts the server side (Vite reloads its config); the page
reconnects by itself.

**Never experiment on your real library.** Run a second copy against a scratch copy of your data:

```sh
cp -r data /tmp/scratch-data
DATA_DIR=/tmp/scratch-data npx vite --port 5199 --strictPort --bypass-lock
```

`--bypass-lock` is Vite's own flag: without it, Vite refuses to start a second dev server for the
same project. Note that the copy you normally use (`npm run dev`) also picks up code changes as you
save them, so background work you change runs against your real library right away.

## Project layout

```
server/             Node side (runs inside Vite)
  plugin.js         mounts the API in `vite` and `vite preview`; disposes it on restart
  api.js            /api/* routes (the header comment lists them all), range-request audio streaming
  db.js             the CSV tables: cached loads, serialized atomic writes, hand edits picked up
  csv.js            CSV parsing and writing
  library.js        everything the API does: setup/import, tracks, playlists, folders, links, backups,
                    covers, the changes feed, and the background work (fill, quiet linking, auto-link)
  variants.js       other versions of a song: the words that mark a version (live, acoustic, demo,
                    alternate, remix, remaster, edit), which search results are the same song by the
                    same artist, and their kinds (pure: library.js does the searching)
  health.js         link health: links checked again (when one doesn't play, when a track plays, a
                    playlist's on request, a few in the background), replacements for the ones that
                    stopped working, link-health.csv (Home's Broken links); backup YouTube links
                    (opt-in) for tracks that play from one source only
  spotify.js        reads the Spotify export's playlists (my_spotify_data.zip, or Playlist1.json…); name normalizing
  links.js          details from Spotify/Bandcamp/YouTube/SoundCloud links, Spotify playability, Bandcamp
                    streams and whether a Bandcamp track still plays
  spotifyapi.js     Spotify Web API search (tracks and albums) and match scoring
  spotifyuser.js    your Spotify account: sign-in, what you're playing / played last, starting a track on
                    the page's own Spotify player (playOn)
  youtube.js        YouTube search, best-match picking, video lengths, link details
  bandcamp.js       Bandcamp search and best-match picking
  soundcloud.js     SoundCloud links (tidying, share links followed), oEmbed details, whether a track plays
                    embedded (no API, so no search: its keys need Artist Pro, and its terms rule out mixing services)
  coversearch.js    album covers from Apple Music, Spotify and Bandcamp ("Choose cover…")
  match.js          shared matching: words in order, similar names, same length, same song, albums
  limits.js         rate limits: who asked us to wait, shared pacing, waits that outlast a restart
  safefetch.js      reading a page whose address came from outside (an artist's own Bandcamp domain):
                    public internet only (each redirect checked), and a few MB at most
  localcopies.js    copies of local files on this computer when the music folder is a network share
  plays.js          the play log (plays.csv: appended, deduplicated by id) and the listening summaries for Stats
  spotifyhistory.js your Spotify listening history (a data download's zip or JSON) as plays, without duplicates
  files.js          the local music folder: browsing, index, tags, matching, dropped files
  art.js            local covers (folder image or embedded), cached per album folder
  artistart.js      artists' pictures: artist.jpg, else Spotify (artist page → oEmbed), else Deezer; downloaded once
  inbox.js          the inbox (your Spotify playlist "Playlister"): inbox.csv, library matching, playlist suggestions
  genres.js         artists' genres from Deezer (album genres as shares), learned in the background; genre fit
  deezer.js         Deezer's public API: finding an artist (by a track of theirs), their album genres; paced
  auth.js           the optional password: scrypt hash, signed session cookies, this-computer-only without one
  spotifysync.js    Spotify Sync: synced playlists both ways (spotify-sync.json), each round (every 5 min, and
                    after your changes settle), bringing playlists in, DELETED_ renames, held removals, the
                    pause (classify: down, API changed, signed out, refused, asked to wait), turning it on
  syncmerge.js      the three-way merge (last synced, Spotify now, Playlister now → both sides) and the
                    requests that make Spotify's side so (removals, positioned additions, or a rewrite)
  sharing.js        shared playlists: which links a page shows (shareLinks), shares.json, putting pages
                    and local covers up, taking them down, updating them when their playlist changes
  sharepage.js      a shared playlist's page: one HTML file, its style and its player script inside
                    (YouTube's, SoundCloud's and Spotify's embedded players; the next track follows)
  s3.js             S3-compatible storage (Amazon S3, R2, B2, MinIO…): settings, addresses, Signature
                    Version 4, put/delete, and the check (put, open publicly, delete)
  util.js           small helpers (HttpError, atomic writes one at a time per file, a size-limited
                    unzip, paths)
  hostpaths.js      in a container: /music and /data shown as on your computer (PLAYLISTER_HOST_*), and back
src/                the page (Svelte 5)
  App.svelte        layout, keyboard shortcuts, dialogs
  lib/
    store.svelte.js     the library in the page: tracks, playlists, views, search, writes
    player.svelte.js    playback: source choice (the play order you set) and fallback, queue, Spotify
                        preview detection, picking up where you left off after a reload
    engines.js          the players: <audio>, YouTube's and Spotify's embedded players
    spotifysdk.svelte.js  Spotify through your account: the Web Playback SDK (the page as a Spotify
                        player), its state, and SpotifySdkEngine
    waveform.svelte.js  the seek bar's waveforms: a local file decoded at 8 kHz in an
                        OfflineAudioContext, 288 loudness/peak points kept in localStorage; a
                        stylised wave for other sources; `shape` turns them into bars
    input.js            touch vs mouse (a tap plays), phone-sized screens, longPress, swallowNextClick,
                        closeOnBack (a phone's Back closes what's open)
    toplayer.js         keeps the player and its panels usable over an open window (followWindows)
    auth.svelte.js      the optional password: signed in or not, signing in and out
    artists.svelte.js   artists' pictures (from the server's cache)
    names.js            artist and album pages (#/all?artist=…, #/all?album=…&artist=…): links, and an
                        artist field split into its artists (store.artists)
    actions.js          what menus and buttons do (most user flows live here)
    ui.svelte.js        open dialogs, menus, prompts, the sidebar
    quiet.svelte.js     quiet linking for the open playlist
    jobs.svelte.js      the auto-link job (progress chip, review)
    linkcheck.svelte.js a playlist's link check (⋯ → Check links): its progress, for the header
    versions.svelte.js  other versions of tracks (VersionsDialog), asked of each source at once and kept
                        an hour, so the window opens again at once
    spotifycheck.js     on-screen Spotify playability checks
    spotifynow.svelte.js  what you're playing on Spotify
    copies.svelte.js    progress of the local copies, and what to copy first
    later.js            a timer that waits while the page is hidden (for polling)
    listening.svelte.js what counts as a play (time heard), kept in the browser until the server has it
    fuzzy.js            fuzzy track search
    covers.js           cover sizes and playlist mosaics
    sources.js          source names, colors, link parsing
    selection, dnd, undo, toast, ticker, api, icons, util
  components/       Home, Sidebar, Hero (the header: a playlist's, All tracks', an artist's or
                    album's), ArtistLinks (a track's artists, each a link), TrackList/TrackRow, SearchBox, Player,
                    SeekBar (glides between position reports; the track's colour, the loaded
                    part, hover time, drag, keys; opens into the waveform: about a bar per
                    2.8 px, contrast-stretched, tapered at both ends), FullPlayer (phones),
                    MenuSheet (menus on phones), NowPlaying (the panel about the track), PlayerDock,
                    QueuePanel, SelectionBar, JobStatus, Stats, VersionsDialog (other versions of a
                    song: every source at once, grouped by kind, preview, add after the song), ShareDialog
                    (a playlist as a web page; ShareStorageForm: where pages go, also in Settings'
                    ShareSettings), Spotify Sync's SyncPicker (choosing playlists: Welcome, Start over,
                    Settings), SyncSetupDialog (on for a library you have, back on, more playlists),
                    SyncOptions (their shared options), StepBar (the steps in it and in Start over),
                    SyncSettings and SyncNotices (Home), SettingsDialog (its sections as cards, listed beside them or as chips
                    above them, the one in view lit; on/off settings as rows with a switch), and the
                    dialogs (CopiesDialog:
                    what's being copied; InboxDialog: tracks from Spotify into playlists; …)
    charts/         Stats' charts: Columns, Heatmap, Segmented (one whole in parts), Ranked, Card, Scope (what a tile counts)
Dockerfile          the server in a container (vite preview on 4173; /data and /music mounted)
compose.yaml        the same with Docker Compose (PLAYLISTER_PASSWORD, volumes)
```

## How it fits together

### The library

- **Reads** go through `db.load()`, which caches the tables and re-reads them when a file changes
  on disk (so hand edits are picked up).
- **Writes** go through `db.mutate(tables, fn)`: one at a time; `fn` changes a copy (of the tables in
  memory when the files haven't changed on disk, else freshly read), then only the named tables are
  rewritten, atomically, and the result stays in memory, so the next read needn't parse anything.
- The page loads the whole library once (`GET /api/library`) and refreshes after its own writes.
  To keep that quick on big libraries, tracks leave out empty fields, and the page works out
  `playlists` (which playlists a track is in) and `locked` itself.
- **Changes made in the background** (a length found, a quiet YouTube link, a cover shared) are
  published to a **changes feed**: `publish(trackId, patch)` on the server, `GET
  /api/changes?since=<cursor>` from the page, which patches those tracks in place
  (`store.followChanges()`) instead of reloading everything.

### Background work (all in `library.js`)

- **The fill** finds what tracks are missing, gently, in passes:
  1. sharing between copies of a track and between tracks of an album (no network);
  2. Spotify playability, length and cover; then whether YouTube videos and SoundCloud tracks play
     embedded (oEmbed), with SoundCloud artwork for tracks without a better cover;
  3. local file tags;
  4. Bandcamp and YouTube lengths;
  5. albums for Spotify links;
  6. local covers.

  Lookups that found nothing aren't retried (`.cache/fill-tried.json`).
- **Quiet linking** runs for the open playlist: other copies first (`copyFromTwins`), then YouTube
  searches, linking only clear matches.
- **Auto-link jobs** (one at a time) search Spotify or YouTube for many tracks and keep the matches
  for review (`.cache/autolink-review.json`). Every search result is remembered for 30 days
  (`.cache/autolink-memory.json`, merged on save so a restarting server never loses results).
- **Local copies** (`localcopies.js`), for a music folder on a network share: one copier per data
  folder (a lock file); a whole-file read of an uncopied file is saved as it streams, one read per
  file at a time (two would share the partial file), small reads one file at a time (a slow share holds one of Node's 4 file
  threads per read), paused while a track streams from the share, and stopped by `dispose()` when
  the dev server reloads. The queue is sorted by priority (3 playing, 2 coming up, 1 the open
  playlist), and each item keeps a `why` for the copying window (`CopiesDialog.svelte`), which asks
  `GET /api/local-copies?next=60` every 1.5 s while it's open (`copies.watch()`). Browsing the
  music folder and reading a file in it for you (`browse`, `localMatches`, `searchFiles`,
  `inspectLocal`, linking a file) call `copies.holdFor()`: the file under way pauses its reads
  (keeping what it has) until 20 s after the last of them. The page learns a file was copied from
  `/api/changes` (`local_copy`), asked for whenever the copied count it polls changes, whatever the
  status (the last file leaves it `done`; a file saved as it plays can be copied while paused);
  `copies.note(track)` turns that into "plays from its copy / from the share, and why", for the
  panel about the track and the local source icon.
- **Link health** (`health.js`, created by `library.js`, which lends it the database, saving a
  status, replacing a link, finding a file, other copies and the searchers): one queue, one link at
  a time, paced. `POST /api/links/played` is the page saying a link played (noted; the track's
  other links are queued if due) or didn't (asked now, answer returned so the page can strike it
  through; a replacement is queued). A link is due after a day, a week if it's broken with no
  replacement or was already known not to play; when each was last checked is in
  `.cache/link-checks.json`, saved at most every 20 s. A check that finds a link newly broken logs
  it (`link-health.csv`) and queues a replacement: another copy (`twinIndex`), the music folder
  (`files.autoLink`, a clear match), or the source's searcher (clear matches, verified to play).
  Six "doesn't play" answers in a row from one source, none playing in between, hold that source for
  30 minutes (the sixth isn't believed); a 429 holds it for as long as asked. A playlist check
  (`POST /api/links/check`) is a job over the same queue, with counts for the header. Every 30
  minutes, four tracks with links due (longest unchecked first) are queued. Links you change
  (`updateTrack`, `setLinks`, auto-link) put their entry right (`health.linked`); the fill's first
  looks at new links count as checks (`noteChecked`). With `settings.backupLinks` on, each
  round also queues one track for a backup YouTube link (`library.js`'s `backupCandidates`: one
  playable source or none, ordered by that, then plays, then being in a playlist); what was tried and
  added is in `.cache/backup-links.json`, which `GET /api/links/backups` summarizes for Settings.
- **Spotify Sync** (`spotifysync.js`, created by `library.js`, which lends it your account's token,
  Playlister's playlists and their tracks (by Spotify id), and writing them: `applyLocal`,
  `importPlaylist`, `folder`; `findVersion` is `health.linkTrack(id, ['spotify'])`). Each synced
  playlist keeps `base`, its Spotify ids as last synced on both sides: `syncmerge.js`'s
  `mergeSync({ base, remote, local })` keeps each side's changes since (multisets; Playlister-only
  tracks, sid null, keep their slots; order: Spotify's if only it moved, else Playlister's), and
  `remoteOps` turns Spotify's side into requests (removals by URI only when no copy stays,
  positioned additions in runs of 100, else a rewrite; never a rewrite when Spotify's playlist has
  local files or episodes). A round (every 30 s, when due: Spotify's list every 5 minutes, local
  changes a minute after the library last changed, or a playlist asked for) reads `/me/playlists`
  (version ids), renames playlists deleted here, drops ones deleted on Spotify, brings new ones in
  or offers them, then syncs each playlist whose version moved or that changed here since its
  last sync (`changedHere`: compared with `base`, so a change made before a restart still goes),
  always reading Spotify's side in full first (`playlistItems` refuses a short read; the list's
  version id can lag) and writing Playlister's first (`from`: unchanged since, or it waits).
  `writing` marks a write to Spotify under way: one cut short is merged with no base next time
  (nothing removed). With Spotify local files in it, the base is what Spotify has after the write,
  and what it couldn't take is `unsent` (not sent again until it changes). Start over and a
  restore run inside `exclusive` (no round or import meanwhile). Removals over `tooMany(n)` set `held` until `decide`. A synced playlist missing from a complete
  `/me/playlists` (`myPlaylists(…).complete`) on two reads `GONE_AFTER` apart is deleted on Spotify:
  `goneOnSpotify` does what `whenGone` says (`moveToFolder` into "Deleted in Spotify",
  `deletePlaylist`, or nothing), `MANY_GONE` at once set to delete are moved instead and `held` on
  `gone` until `dismiss({ remove })`. `account({ check })` asks Spotify who a new sign-in is (the
  library's `key`, a hash of the refresh token) and pauses (`account`) if it isn't the `userId`
  synced with; `enable` adopts the new one. Errors carrying
  `err.spotify` (spotifyuser.js's `api` tags them) pause the whole sync (`classify`); others are
  noted on that playlist. The page reloads when the sync changed playlists (`changes` reports a
  reset when the cursor's third part, `syncRev`, moved), and polls every minute while sync is on.
  Pairs are by id; names have their own step in a round (`syncNames`, before anything is made, held
  playlists too), as a rename may not move Spotify's version id: `there` is what Spotify had, `was`
  the name just replaced (the API can give it for a while). `known` (your Spotify playlists' names,
  saved by `syncable`) is what `clash` and `nameTaken` (create and rename in `library.js`) look in.
  Anything that would make a playlist goes through `counterpart`/`join` (into Playlister) or `make`
  (on Spotify: noted in `making` first, so a lost answer doesn't make a second).
  Turning it on for a library you have: `matches`, `preview` and `enable`, where the source of truth
  for the first sync is just the `base` (Spotify's: Playlister's tracks; Playlister's: Spotify's;
  both: none).
- **Sharing playlists** (`sharing.js`, created by `library.js`, which lends it the storage settings,
  a playlist's tracks with their working links and covers (`sharePageData`), local covers, and the
  database's in-memory copy as its change signal): `sharepage.js` renders the page; local covers go
  up once, beside the pages, named by their content (`covers/<sha1>.jpg`), and are deleted when no
  page uses them. A page is rendered with a fixed date for its hash, and put up again only when
  that changes (`catchUp`): the library is looked at every 15 s, and pages go up once it's been
  still for a minute with no link check or link search running (`settling`), or ten minutes after
  the first change; a failed upload is tried again ten minutes later. Each record keeps `frozen`
  (the name, description and track ids the page last showed from the live playlist): a page with
  `auto` off is rebuilt from it in the background, its tracks' links as they are now, so link
  health's fixes reach it but renames and reorders don't (`pageData(id, frozen)`). After a first
  share, `library.js` `afterShare` runs link health's playlist check (after any other under way),
  then looks for links for the tracks with none working online (`linkOffline` →
  `health.linkTrack`: `findReplacement`'s twins, then a clear match that plays on YouTube, Spotify,
  Bandcamp); its progress is the Share window's `linking` (`phase` checking, then finding), and
  it's done once the page has what came of it. Link health's sweep picks shared playlists' tracks
  first (`deps.priority`: `sharedTrackIds`). Records (`shares.json`) carry the storage's `place` (endpoint,
  bucket, folder): a page shared elsewhere isn't updated or deleted from here. `s3.js` signs with
  Signature Version 4 (checked against AWS's published examples) and speaks path-style to any
  endpoint, virtual-hosted to Amazon. The preview (`GET /api/share-preview/:id`) is served without
  the `X-Playlister` header, like cover art, as it opens in a tab of its own.
- **Rate limits** (`limits.js`): every call to an outside service goes through `whenReady(key)`
  (wait, or fail fast, while the service asked us to wait), `noteLimit(key, ms)` on a "429", and
  `pace(key, gap)` to space requests out. Background work pauses on a limit and carries on with the
  same track; waits over half an hour stop it cleanly instead.

### Stats

- **Plays** are recorded by the page (`listening.svelte.js`): the player reports each track's start,
  its position updates and its end. Time heard grows only by how far playback moved since the last
  update, and only when that isn't more than the time that passed, so seeks and pauses don't count.
  A play is kept in `localStorage` (every 10 s while playing) until `POST /api/plays` confirms it;
  when the page goes away it's sent with `fetch(…, { keepalive: true })`, and a later visit sends
  anything left. Plays have ids, so a play sent twice is saved once (the longer copy wins).
- **`plays.csv`** (`server/plays.js`) is separate from the library tables: it's appended to rather
  than rewritten, and loading the library never reads it. It's rewritten only when many longer
  copies of earlier plays have piled up.
- **`GET /api/stats?period=&tz=`** summarizes the plays in the page's time zone and reports what's
  stored where. The library part of Stats is worked out in the page from what it already has.
  Local times use the time zone's offset per day, looked up again by the quarter hour on days the
  clocks change; the streak walks back from the latest play, so a long history only costs the
  period you look at (plus the totals for *All time*).
- **Spotify listening history** (`server/spotifyhistory.js`, `SpotifyHistoryDialog.svelte`): the
  page picks files with the server-side file picker (`show: 'export'`: .zip and .json), then
  `POST /api/plays/spotify/preview` says what they'd add and `POST /api/plays/spotify` adds it
  (`DELETE` takes it out). Both Spotify downloads are read: *Account data*
  (`StreamingHistory_music_N.json`: `endTime` to the minute, `msPlayed`) and *Extended streaming
  history* (`Streaming_History_Audio_….json` or the older `endsong_N.json`: `ts`, `ms_played`,
  `master_metadata_*`, `spotify_track_uri`, `reason_end`, `incognito_mode`). Files are told apart by
  their fields, not names; zips are read one history file at a time (`fflate`'s `filter`).
  - Imported plays get ids from what they are (`spx-…` extended, `spa-…` account data), so the
    same file adds nothing the second time, and they can be removed by id.
  - A play that's already there another way (the same track, by library id or by title and artist,
    heard over at least half of the same time) is kept once: the same stream in both downloads
    (the extended copy replaces the account-data one: it has the album and the time to the second),
    or one played in Playlister through Spotify's embed, which Spotify logs too.
  - Streams map to library tracks by Spotify id, else by title and artist (also the first of
    several artists). Imports rewrite `plays.csv` in one go (`plays.rewrite`).
- **Chart colors** were checked with a palette validator for separation under color blindness on
  the dark surface. The source colors are darker steps of the source icons' colors, in a fixed
  order: Spotify, Bandcamp, SoundCloud, YouTube, Local (SoundCloud's orange sits between Bandcamp's
  teal and YouTube's red: next to Spotify's green or Local's amber it's too close for some
  color-blind eyes). Single-series charts use the accent color.

### Home and the inbox

- **Home** (`Home.svelte`, `GET /api/home`): this week's summary (`summarize` for a week), the
  playlists played from lately (the latest play per playlist), and the inbox's summary.

- `checkInbox` (library.js) runs 15 s after start, every 30 min, and each time Home opens
  (`GET /api/home?check=1`; not within 10 s of the last check). Home's other reloads (a play
  saved, the inbox closed) check only when the last check is over 3 min old. It finds your own
  playlist named "Playlister" (`GET /me/playlists`, owner = `/me`), and reads its tracks
  (`/playlists/{id}/items`, or `/tracks` for apps made before Spotify's February 2026 changes).
  Opening Home and *Check now* read them every time (`force`); the background checks only when its
  `snapshot_id` changed (the one in `/me/playlists` can lag behind tracks just added).
- Tracks not in `inbox.csv` yet are matched to the library (`libraryIndex`: Spotify id, else
  title + first artist) and recorded once: `already` (in a playlist) or `pending`. Rows are never
  looked at again, except `pending` ones, which become `already` when the track gets into a playlist
  another way (`settleInbox`).
- `suggester` (inbox.js) leaves out the playlists in `settings.inboxSkip` (`PUT /api/inbox/skip`),
  then ranks playlists by how many tracks by the artist they have; ties broken by
  genre fit (cosine of the artist's genre shares and the playlist's summed shares, playlists with
  at least 3 tracks of known genre); no artist match: the best genre fit of at least 0.6; fits
  within 0.005 of each other are ties (no suggestion). `GET /api/inbox` starts learning genres
  (genres.js) when a task has no suggestion: the tasks' artists first, then your playlists'
  artists by track count.
- `POST /api/inbox/apply` adds missing tracks (`insertTracks`, with the Spotify link) and appends
  them (`appendToPlaylist`) in one write, then marks the rows `added`.

### Matching

Deciding whether a search result, a file or another track is *the same song* is spread over a few
places, sharing `match.js`:

- `spotifyapi.js` (`rankSpotify`, `judge`) and `youtube.js` (`rankVideos`, `judgeVideos`) sort
  results into clear, very close, close and weak;
- `files.js` matches local files to tracks;
- `match.js` has the shared pieces: `inOrder` (title words in order), `similar` (names, allowing
  spelling and word order), `sameLength`, `sameSong` (another track in the library is the same
  recording), `titlesAgree` and `albumKey`.

### Playback

`player.svelte.js` picks a source for each track (`playableSources`, in `playOrder()`), falls back
to the next one when a source fails, and drives one engine per kind from `engines.js`: an `<audio>`
element (local files and Bandcamp), YouTube's IFrame API, SoundCloud's Widget API and Spotify's
iFrame API (all three in the dock, bottom right), and `spotifysdk.svelte.js`'s `SpotifySdkEngine`.
Spotify's embedded player doesn't report whether it plays a preview or when a track ends, so both
are inferred from its position and duration updates.

**SoundCloud** (`SoundCloudEngine`): the widget is loaded once and `load()`ed with each track; a
seek to the starting point waits for its first PLAY. Once it has loaded a track it reports
`on.sound({ seconds, preview })` from `getCurrentSound()`: the full length (saved for a track
without one, through `POST /api/tracks/soundcloud-played`, once it really plays, which also marks
the link `ok`) and whether only a preview plays (`policy: 'SNIP'`, SoundCloud Go+). A preview, an
ERROR event or no start within 15 s puts the track's SoundCloud link last for the session
(`soundcloudAside`) and moves on; after an ERROR the server asks oEmbed (`soundcloud-check`), whose
answer alone marks the link. A set's tracks are read with `soundCloudSetTracks()`: a hidden widget,
`getSounds()` until every sound has its details. Saved play orders from before SoundCloud get it
after Bandcamp (`playOrderOf`).

**Spotify through your account** (`spotifysdk.svelte.js`): when the account is connected with the
playing scopes (`spotifyUser.canStream`, from the scope saved at sign-in) and it isn't turned off in
this browser, Spotify tracks use Spotify's Web Playback SDK instead of the embed: full tracks for
Premium, phones too. `prepareSpotifySdk()` (App.svelte) connects it with the page: the SDK asks for
tokens (`GET /api/spotify/playback/token`, short-lived; the refresh token never leaves the server)
and becomes a Connect device; the first `pointerup` / `keydown` calls `activateElement()`, which
mobile browsers need before it may make sound. Each track: `POST /api/spotify/playback/play`
(`{ deviceId, uri, positionMs }`), one Web API request; a 404 (`code: 'no-device'`) reconnects it
once and tries again. Its `player_state_changed` events, and `getCurrentState()` every 500 ms
while playing (local, no requests), give the time; the end is the track stopping back at 0:00
right after being near its end, or Spotify moving on to something of its own (then it's paused:
Playlister plays what's next). The SDK's `initialization_error` / `authentication_error` /
`account_error` are fatal for the session (`spotifySdk.status = 'failed'`): the track carries on in
the embed (`#sdkFallback`), which plays Spotify tracks from then on. On a page that isn't a secure
context (`http://` from another device: no EME there) it doesn't load the SDK at all, and fails at
once with `spotifySdk.insecure`, which Settings and a one-time toast turn into "open it with
https://". While it's in use there are
no previews (`playOrder` and `onlyPreview` ignore them), there's a volume, and nothing in the dock
(`player.dockable`). Real Spotify can't run headless: tests stand in for the SDK (a fake
`Spotify.Player` served for `sdk.scdn.co/spotify-player.js`) and for the Web API (a fake `fetch`).

What's playing is kept in `localStorage` (`playlister:now-playing`: the track, source, context
and queue, written when they change; `playlister:now-playing-at`: the position, every 5 s, on pause
and seek, and when the page is hidden). `player.restore()` (called once the library has loaded)
brings it back as `parked`: shown, paused, nothing loaded. Play then calls `#start` with `at`,
and each engine's `load(target, { at })` starts there (`currentTime` once the audio's metadata is
in; YouTube's `start` / `startSeconds`; Spotify's `loadUri(uri, false, startAt)`, applied on
`play()`. A seek right after `play()` doesn't work there: the embed reports "playing at 0" before
the track loads, and with full tracks it then starts from 0:00. If it still begins well before
`at`, one seek once its position moves; through your account, `position_ms` when it's started).

On a phone (≤ 760 px), the player bar is a mini player; a tap on it opens `FullPlayer.svelte`
(`ui.fullPlayer`, via `openFullPlayer` / `closeFullPlayer`, which add and drop a history step so
the phone's Back button closes it). The dock's YouTube or Spotify player can't move in the DOM
(an iframe reloads when moved), so while the full player is open it's moved on screen, by CSS,
onto the artwork: `FullPlayer` sets `--fp-art-*` and `.fp-open` on `<html>`, `PlayerDock` reads
them. Its swipes: the first few pixels of a press decide the way. Down (the top bar, the artwork)
closes it; sideways (the artwork, the title) drags the artwork with the neighbours beside it
(`player.peekNext`, `player.peekPrev()`), and past a third of its width, or flicked, it slides on
and calls `player.next()` or `player.prev({ restart: false })`.

The other swipes go through `swipe()` (`input.js`), an attachment: the first few pixels decide the
direction (only the ones asked for count; anything else stays a tap or a scroll), `move` follows
the finger, `end` gets the distance and the flick's speed, and the click that ends it is swallowed.
The element needs a `touch-action` that leaves those directions to the page (`pan-y` for sideways
ones: on phones `.view` and `.topbar` have it, the sidebar and queue's contents too), or the
browser takes the gesture for scrolling and cancels it. Where they are: the shell (a swipe to the right
opens the sidebar, from anywhere but a track row, unless within `EDGE` px of the left edge, and
what scrolls sideways, `inSidewaysScroller`; on the open sidebar or the scrim, a swipe left closes
it; both set the drawer's transform as the finger moves, then let its CSS transition finish; none
of it while the full-screen player, a window, a menu or a panel is open), the track list's body
(a row swiped right is queued; `.swiping` / `.armed` on the row, `--sx` its offset), the mini player (`Player.svelte`: sideways, next or previous; up, the full
player; its seek bar is `SeekBar` with `grab="knob"` and `flat`: only the dot, through a bigger
invisible handle, takes a finger, and drags from where it was; no waveform), the queue (right), the panel about the track (down, from its header) and `CoverView`
(up or down).

### The API

Routes are in `server/api.js`, and its header comment lists them all. Every request needs the header
`X-Playlister: 1`, which other websites can't send. The only exceptions are audio streams, local
covers and the Spotify artist/album redirects, which the page loads as plain URLs.

## Keeping it quick

Measured on a library of 5,344 tracks and 73 playlists:
- the library response is about 2 MB and builds in 10–20 ms; a write takes a few ms on the server;
- CSV parsing copies runs of text rather than characters (`csv.js`), about 8 ms for a 1.2 MB
  `tracks.csv`;
- link parsers in the page remember their answers (`sources.js`): which source a track can play
  from is asked about every track of a list on every update;
- fuzzy search keeps each text's folded form and word starts (`fuzzy.js`), about 20 ms a
  keystroke over the whole library;
- the track list only renders the rows on screen, and measures itself at most once a frame.

Getting it to the page, which matters most for a phone over Tailscale:
- JSON answers over 2 KB are compressed (`sendJson` in `api.js`: brotli, else gzip; the library
  goes from 1.9 MB to under 300 KB). Compression runs on the main thread on purpose: Node's file
  threads may be stuck behind a slow network share.
- the library carries an ETag; the page asks with the last one (`apiIfChanged`) and gets `304` with
  no body when nothing changed, which is most refreshes.
- the built app's hashed files (`/assets/*-<hash>.*`) are cached for good (`cacheHashedAssets` in
  `plugin.js`); `index.html` is not, so a new build shows at once. Inter is bundled
  (`@fontsource-variable/inter`), not fetched from Google before the first paint.
- windows and pages opened now and then (Settings, Stats, the dialogs) are loaded the first time
  they're wanted (`later` in `App.svelte`), not with the app.
- polling (copies, background jobs, quiet linking, library changes) waits while the page is hidden
  (`later.js`) and catches up when it's shown again; YouTube's position timer stops while paused.
- on a touch screen the player bar doesn't fetch a waveform (it has none to show there), and the
  seek bar moves once per device pixel rather than every frame.

On the server:
- a table that a save didn't change isn't written again (`db.js`); the list of local copies is saved
  at most every 20 s while copying.
- a copied file's status comes from the copy, without asking the share; folder checks (`probe`)
  run one at a time per folder.
- a scan of a music folder on a network share is reused for 12 hours (`setScanAge` in `files.js`);
  a search or suggestion that finds nothing rescans if the scan is over a minute old.

To measure, profile in a browser against a scratch copy of a real library (see
[Checking your work](#checking-your-work)).

## Ground rules

- **Never lose or overwrite the user's data.** Automatic work only fills empty fields; it never
  replaces a link, a cover the user chose (`chosen_cover`) or anything they typed. Links the user
  removed (`unlinked`) are never suggested or added again.
- **Keep the CSV format compatible.** New columns go in `TABLES` in `db.js` (older files gain them
  as empty columns); unknown columns are kept.
- **Be gentle with outside services.** Go through `limits.js`, remember results instead of asking
  again, and do slow work in the background with visible progress.
- **Say what's happening.** If something is slow, paused or skipped, the page says why, in plain
  words. Toasts live in the top layer (a `popover`, raised again whenever a window opens), so
  they show over open windows too.
- **Touch is its own input.** `input.js`: `touchInput()` (the last press was a finger: a tap on a
  track plays it, a long press opens its menu), `smallScreen()` (menus become `MenuSheet`s), and
  `swallowNextClick()`: a press that closes a pop-up (menu, panel) must not also act on what's
  under it, so call it from that press's `pointerdown`. Anything with a right-click menu needs a
  long press too, `{@attach longPress((node) => …)}`: phones have no right-click (an iPhone sends
  no event for a long press at all, and Android's comes with its own menu, which this keeps away).
  Make things `draggable` only with a mouse (`mouseDevice`): on a touch screen a long press on a
  draggable element starts a drag instead. Menus close when the window's width changes, not its
  height (a phone's keyboard or address bar). Whatever opens over the page (a menu, the sidebar, a
  panel) closes with a phone's Back: `closeOnBack(close)` when it opens (in an `$effect`), and the
  function it returns when it closes. It's a `CloseWatcher` (Chrome on Android; not with a mouse,
  where Esc is handled where each thing is). `<dialog>`s close with Back by themselves, and the
  full-screen player has a step in the history instead (`openFullPlayer`).
- **Reordering without HTML drag and drop.** *Reorder tracks* (`startReorder` / `endReorder`,
  `ui.reorder`) is how touch screens reorder a playlist: TrackRow shows a ≡ (`.grip`,
  `touch-action: none`) instead of ⋯, and TrackList drags it with pointer events captured by the
  list's body (`setPointerCapture`: the virtualised rows come and go as it scrolls), working out
  the drop line from the pointer's height (`ROW_H`) and scrolling near the edges each frame
  (`edgeScroll`: below where the list's header sticks, above the player and the bar). Taps pick
  tracks; dragging a picked one moves them all (`moveTo`), one that isn't moves alone with
  `{ select: false }`, which keeps the selection on its tracks. SelectionBar becomes the mode's
  bar (move to top / bottom, Done). It ends on Done, Back, Esc, another page, or a sort, search or
  filter (no own order to change then).
- **Windows keep clear of the player.** Size a dialog from `var(--room)` (the screen height, less
  the player while it shows), not `100dvh`. The player and what it opens (queue, track panel,
  cover view, menus) sit in `display: contents` wrappers with `{@attach followWindows}`
  (`toplayer.js`): a modal dialog makes everything outside it inert, so they move into the
  topmost open one, and back when it closes. A panel that closes on Esc should `preventDefault()`
  when it's inside a window, so the window stays open.
- **Svelte 5 style:** runes, snippets and attachments; no `{@const}`.
- Comments explain *why*; user-facing text is plain and specific.

## Checking your work

- `npm run check` must report 0 errors and 0 warnings, and `npm run build` must succeed.
- There's no automated test suite yet. Changes are checked in a real browser against a **scratch
  copy** of a library (see [Running it](#running-it)), for example with Puppeteer driving a headless
  Chromium-based browser.
- To test without touching real services, start the scratch server with a stand-in for `fetch`:
  `NODE_OPTIONS="--import ./stand-in.mjs"`, where the module replaces `globalThis.fetch` and answers
  the requests you care about (a search, a "429") itself. `yt-dlp` runs as a separate program, so
  put a fake one first on `PATH` too.
