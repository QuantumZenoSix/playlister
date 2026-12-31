/**
 * Connect-style middleware exposing the library over /api/*.
 *
 *   GET    /api/library                      everything the app shows
 *   GET    /api/local/:id                    stream a track's local file (Range supported)
 *   GET    /api/tracks/:id/covers?search=1&q=  covers to choose from (its links, its album; or searched for)
 *   GET    /api/tracks/:id/variants?source=&fresh=1  other versions of it (live, acoustic, demos, alternate takes, remixes,
 *                                             remasters) on spotify|youtube|bandcamp|local → { source, results, note }
 *   POST   /api/variants/add                 { trackId, playlistId?, variant }: one of those as a track of its own
 *                                             (after the song in the playlist) → { id, created, added }
 *   GET    /api/music-file?path=             a file in the music folder, to preview (audio files inside it only)
 *   POST   /api/tracks/cover                 { changes: [{ id, url }] }: the cover you chose ('' = automatic)
 *   POST   /api/tracks/youtube-check         { id }: ask YouTube now whether its video may play here → { status }
 *   POST   /api/tracks/soundcloud-check      { id }: ask SoundCloud now whether its track may play here → { status }
 *   POST   /api/tracks/bandcamp-check        { id }: ask Bandcamp now whether its track still plays → { status }
 *   POST   /api/tracks/soundcloud-played     { id, link, seconds }: SoundCloud's player played it (and how long it is)
 *   GET    /api/local-copies?next=           copies of local files on this computer (network music folders): progress (next: list that many files waiting)
 *   POST   /api/local-copies                 { mode?: auto|always|off, paused?, remove?, removeSpares? }
 *   POST   /api/local-copies/prioritize      { trackIds, priority }: copy these first (playing, coming up, on screen)
 *   GET    /api/art/:key                     a local album folder's cover art (folder image or embedded; cached)
 *   POST   /api/artists/art                  { artists: [{ name, title? }] } → { art: { [name]: url | null } }: artists'
 *                                             pictures (artist.jpg, Spotify, Deezer; downloaded once, see artistart.js)
 *   GET    /api/artist-art/:key              one of those pictures
 *   GET    /api/home?tz=&check=1             Home: this week's listening, playlists played lately, the inbox (check=1: read the inbox playlist now),
 *                                             and links that stopped working (as /api/links)
 *   POST   /api/links/played                 { id, source, ok }: the page played a track's link, or couldn't (see health.js) → { status }
 *   GET    /api/links                        links that stopped working: { entries, open, fixed, checked, cleared }
 *   POST   /api/links/clear                  { ids, restore? }: take entries off that list (or put them back) → { changed }
 *   POST   /api/links/again                  { id }: look at an entry's link again now → { queued }
 *   POST   /api/links/check                  { playlistId }: check a playlist's links (those due a check) → { job }
 *   GET    /api/links/check                  → { job }: its progress
 *   POST   /api/links/check/cancel           → { job }
 *   GET    /api/links/backups                backup YouTube links (opt-in): { on, added, unsure, none, left, perDay }
 *   POST   /api/links/backups/remove         take off the YouTube links it added → { removed }
 *   GET    /api/inbox                        the inbox (your Spotify playlist named "Playlister", see inbox.js):
 *                                             { summary, tasks: [{ …, suggestion, options }], dismissed, genres }
 *   POST   /api/inbox/check                  read that playlist on Spotify now → summary
 *   POST   /api/inbox/apply                  { items: [{ id, playlistId }] } → { added, created }
 *   POST   /api/inbox/dismiss                { ids, restore? } → { changed }
 *   PUT    /api/inbox/skip                   { playlistIds }: the playlists never suggested (catch-alls) → { skip }
 *   POST   /api/plays                        { plays: [{ id, played_at, seconds, source, track_id, title, artist, album,
 *                                             playlist_id, playlist }] }: what you listened to (for Stats) → { saved }
 *   GET    /api/stats?period=&tz=            listening over week|month|year|all (in time zone tz), storage use, and the
 *                                             plays added from Spotify's history { imported: { plays, first, last } }
 *   GET    /api/plays/spotify                the plays added from Spotify's history: { plays, first, last }
 *   POST   /api/plays/spotify/preview        { files: [paths] }: what adding Spotify listening history from these files
 *                                             (my_spotify_data.zip, or its JSON) would add (see spotifyhistory.js)
 *   POST   /api/plays/spotify                { files: [paths] }: add it → { added, already, short, private, … }
 *   DELETE /api/plays/spotify                take the plays added from Spotify's history out again → { removed }
 *   GET    /api/go/spotify/(artist|album)/:id  redirects to the track's artist/album page on Spotify (or a search)
 *
 *   GET    /api/spotify/inspect?path=        what a Spotify export contains
 *   POST   /api/uploads/export?name=         a Spotify export sent from the page (the file as the body) → { path }
 *   POST   /api/setup                        { source: 'spotify', file, keepLinks?, reset? } | { source: 'empty', reset? }
 *   POST   /api/spotify/account/start        { port, origin } → { url } of Spotify's sign-in page (your account)
 *   POST   /api/spotify/account/finish       { code, state } → { name, origin }
 *   DELETE /api/spotify/account              disconnect your Spotify account
 *   GET    /api/spotify/now                  what you're playing on Spotify (or played last)
 *   GET    /api/spotify/playback/token       a short-lived access token for the page's Spotify player (full tracks;
 *                                             needs the account connected with permission to play) → { accessToken, expiresAt }
 *   POST   /api/spotify/playback/play        { deviceId, uri, positionMs }: start a track on the page's Spotify player
 *   POST   /api/import/preview               { file }: what importing a newer Spotify export would add
 *   POST   /api/import/apply                 { file, readd?: [{ playlistId, trackId }], restore?: [names] } (adds only)
 *   GET    /api/backup                       download a zip of everything (library, settings incl. the Spotify API key, review, scan)
 *   POST   /api/backup                       same, with { prefs?: {…page preferences}, includeSecrets?: bool }
 *   POST   /api/export/tunemymusic           { playlistIds?, folderIds? } | { all: true } → a CSV for TuneMyMusic
 *   POST   /api/backup/restore               upload a zip (replaces the library; a backup is saved first).
 *                                             ?mode=settings: settings and caches only (the library stays);
 *                                             ?sameMachine=1: made on this computer, so its service waits apply
 *   PUT    /api/settings                     { musicDir?, spotifyApi?: { clientId, clientSecret } | null, playOrder?: [sources] | null,
 *                                             backupLinks?: bool }
 *
 *   POST   /api/tracks                       create { title, artist, album, duration, local, youtube, …, playlistId? }
 *   POST   /api/tracks/batch                 { items: [track | { existingId }], playlistId? }
 *   POST   /api/tracks/delete                { ids }
 *   PATCH  /api/tracks/:id                   update (details are locked for Spotify imports)
 *   GET    /api/tracks/:id/local-matches     where to look for a track's file
 *   POST   /api/inspect/local                { paths } → suggested details from tags/paths
 *   GET    /api/inspect/link?url=            details for a Spotify/YouTube/Bandcamp/SoundCloud link
 *   POST   /api/inspect/existing             { tracks }: the same tracks, each with the library's track that has its link (a SoundCloud set's, read by the page)
 *   POST   /api/inspect/dropped              { files: [{ name, size }] } → files in the music folder
 *
 *   POST   /api/playlists                    { name, description?, folderId?, index? }
 *   POST   /api/playlists/delete             { ids }
 *   PATCH  /api/playlists/:id                { name?, description? }
 *   POST   /api/playlists/:id/add            { trackIds } (appends, skips ones already in it)
 *   POST   /api/playlists/:id/move           { positions, from, to } moves entries to the end of playlist `to`
 *   PUT    /api/playlists/:id/tracks         { trackIds, from? } replace the order (reorder/remove/undo)
 *   POST   /api/playlists/:id/duplicate
 *   GET    /api/playlists/:id/share         its shared page: { storage, share, counts } (sharing.js)
 *   POST   /api/playlists/:id/share         { auto? }: share it (or put its page up again)
 *   PATCH  /api/playlists/:id/share         { auto }: put its page up again when it changes?
 *   DELETE /api/playlists/:id/share?forget=1  take its page down (forget: one that can't be)
 *   POST   /api/playlists/:id/share/links   look (again) for links for its tracks not online
 *   POST   /api/playlists/:id/share/file    the page as a file, covers inside (a download)
 *   GET    /api/share-preview/:id           the page as it would be, to look at
 *   GET    /api/shares                      every shared page, for Settings
 *   GET    /api/sync                        Spotify Sync: on, paused (why), synced playlists, offers (spotifysync.js)
 *   PUT    /api/sync                        { on?, mode?: 'all' | 'chosen', privacy?: 'private' | 'public', whenGone?: 'folder' | 'delete' | 'keep' }
 *   GET    /api/sync/choices                your Spotify playlists, to choose which to sync
 *   POST   /api/sync/inspect                { ids } (20 at most) → what syncing each would leave out: { playlists: [{ id, unavailable, local, episodes }] }
 *   POST   /api/sync/add                    { spotifyIds }: bring these in, synced
 *   POST   /api/sync/dismiss                { spotifyId }: not offered again; { gone: playlistId | [ids], remove? }: the note read (remove: deleted here too); { clash: playlistId }: one Spotify has another of that name of, left unsynced
 *   POST   /api/sync/drop                   { playlistId }: stop syncing it (both sides kept)
 *   POST   /api/sync/push                   { playlistId }: sync it, with Spotify's of its name (→ { joined: name }), else a new one there
 *   POST   /api/sync/decide                 { playlistId, action: 'apply' | 'keep' }: held removals
 *   POST   /api/sync/now                    { playlistId? }: sync now
 *   GET    /api/sync/matches                this library's playlists, each with Spotify's of the same name
 *   POST   /api/sync/preview                { pairs: [{ playlistId, spotifyId | 'new' }], truth } | { again: true }
 *   POST   /api/sync/enable                 the same, with { all?, privacy?, whenGone? }: sync turned on (or back on)
 *   POST   /api/shares/check                checks where shared pages go (Settings → Sharing)
 *   POST   /api/folders                      { name, parentId?, index? }
 *   PATCH  /api/folders/:id                  { name }
 *   DELETE /api/folders/:id                  (its contents move up)
 *   POST   /api/tree/move                    { items: [{ kind, id }], parentId, index }
 *   POST   /api/tree/sort                    { parentId }
 *
 *   POST   /api/autolink/start               { source: 'youtube'|'spotify', playlistId | trackIds | all } (background)
 *   GET    /api/autolink/review              its proposals, not yet linked
 *   POST   /api/autolink/link                { links: [{ id, value }] }
 *   POST   /api/autolink/discard             throw the proposals away
 *   GET    /api/bandcamp/stream?url=         the (expiring) audio stream of a Bandcamp track
 *   GET    /api/youtube/search?q=&title=&artist=   results for the in-page search window
 *   POST   /api/tracks/links                 { changes: [{ id, source, value }] } set/remove links ('' removes; removed
 *                                             links are never suggested again) → { changed, before }
 *   POST   /api/spotify/check                { trackIds } (≤ 50): can Spotify play their links here? → { statuses }
 *   POST   /api/autolink/quiet               { playlistId, trackIds, checkIds? }: link clear YouTube matches for
 *                                             tracks with nothing to play, no review (background) → progress | null
 *   GET    /api/autolink/quiet               → { quiet: progress | null }
 *   GET    /api/limits                       services that asked Playlister to slow down: { limits: [{ service, seconds }] }
 *   GET    /api/changes?since=<cursor>       background changes (lengths, quiet links, Spotify checks) since a
 *                                             cursor from /api/library → { cursor, busy, fill, changes | reset }
 *   GET    /api/autolink/remembered?source=  → { ids } of tracks whose earlier search results auto-link reuses
 *   GET    /api/bandcamp/search?q=&title=&artist=&album=   results for the in-page search window
 *   GET    /api/spotify/search?q=&title=&artist=&album=    same, on Spotify (needs the Spotify API key)
 *   GET    /api/jobs/current                 progress of that job
 *   POST   /api/jobs/current/cancel
 *
 *   POST   /api/auto-link/preview            { trackIds? } → proposed local files
 *   POST   /api/auto-link/apply              { links: [{ id, local }] }
 *
 *   GET    /api/auth                         { required, signedIn, fromEnv, open, local }: is a password needed (auth.js)
 *   POST   /api/auth/login                   { password } → signs in (a session cookie)
 *   POST   /api/auth/logout                  signs out
 *   PUT    /api/auth/password                { current?, password }: set, change or ('') remove the password
 *
 *   GET    /api/browse?scope=&path=&show=    folder listing for the picker
 *   GET    /api/local-files?q=               search the music folder
 *
 * With a password set, every request needs a signed-in session (a cookie); without one, only this computer is
 * answered (auth.js). Every request except audio streaming, cover art, artist pictures and the Spotify redirects must send `X-Playlister: 1`. Browsers can't add custom
 * headers to cross-site requests without a CORS preflight, so other websites can't read your
 * folders or change your library.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { createLibrary } from './library.js';
import { createAuth } from './auth.js';
import { mediaType } from './files.js';
import { HttpError } from './util.js';

export function createApi({ password = '', open = false, ...options }) {
  const library = createLibrary(options);
  const auth = createAuth({
    dataDir: options.dataDir,
    readSettings: library.settingsStore.read,
    writeSettings: library.settingsStore.write,
    envPassword: password,
    open,
  });

  const routes = [
    ['GET', 'library', () => library.snapshot()],
    ['GET', 'spotify/inspect', ({ q }) => library.inspectSpotify(q.get('path'))],
    ['POST', 'uploads/export', ({ req, q }) => readBody(req, 200_000_000).then((b) => library.saveUpload(b, q.get('name')))],
    ['POST', 'import/preview', ({ json }) => json().then(library.importPreview)],
    ['POST', 'spotify/account/start', ({ json }) => json().then(library.startSpotifyLogin)],
    ['POST', 'spotify/account/finish', ({ json }) => json().then(library.finishSpotifyLogin)],
    ['DELETE', 'spotify/account', () => library.disconnectSpotifyAccount()],
    ['GET', 'spotify/now', () => library.spotifyNow()],
    ['GET', 'spotify/playback/token', () => library.spotifyPlaybackToken()],
    ['POST', 'spotify/playback/play', ({ json }) => json().then(library.spotifyPlay)],
    ['POST', 'import/apply', ({ json }) => json().then(library.importApply)],
    ['POST', 'setup', ({ json }) => json().then(library.setup)],
    ['GET', 'backup', ({ res }) => sendBackup(res)],
    ['POST', 'backup', async ({ res, json }) => sendBackup(res, await json())],
    ['POST', 'export/tunemymusic', async ({ res, json }) => {
      const { name, csv } = await library.exportTuneMyMusic(await json());
      const body = Buffer.from(csv, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Length': body.length,
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
      });
      res.end(body);
    }],
    ['POST', 'backup/restore', ({ req, q }) =>
      readBody(req, 200_000_000).then((b) => library.restore(b, { mode: q.get('mode') === 'settings' ? 'settings' : 'all', sameMachine: q.get('sameMachine') === '1' })),
    ],
    ['PUT', 'settings', ({ json }) => json().then(library.saveSettings)],

    ['POST', 'tracks', ({ json }) => json().then(library.createTrack)],
    ['POST', 'tracks/batch', ({ json }) => json().then(library.createTracks)],
    ['POST', 'tracks/delete', ({ json }) => json().then(library.deleteTracks)],
    ['PATCH', 'tracks/:id', ({ id, json }) => json().then((b) => library.updateTrack(id, b))],
    ['GET', 'tracks/:id/local-matches', ({ id }) => library.localMatches(id)],
    ['GET', 'tracks/:id/covers', ({ id, q }) => library.coverChoices(id, { search: q.get('search') === '1', q: q.get('q') ?? '' })],
    ['GET', 'tracks/:id/variants', ({ id, q }) => library.variants(id, q.get('source') ?? '', { fresh: q.get('fresh') === '1' })],
    ['POST', 'variants/add', ({ json }) => json().then(library.addVariant)],
    ['POST', 'tracks/cover', ({ json }) => json().then(library.setCover)],
    ['POST', 'tracks/youtube-check', ({ json }) => json().then(library.checkYouTube)],
    ['POST', 'tracks/soundcloud-check', ({ json }) => json().then(library.checkSoundCloud)],
    ['POST', 'tracks/bandcamp-check', ({ json }) => json().then(library.checkBandcamp)],
    ['POST', 'links/played', ({ json }) => json().then(library.linkPlayed)],
    ['GET', 'links', () => library.linkHealth()],
    ['POST', 'links/clear', ({ json }) => json().then(library.clearLinkHealth)],
    ['POST', 'links/again', ({ json }) => json().then(library.checkLinkAgain)],
    ['POST', 'links/check', ({ json }) => json().then(async (b) => ({ job: await library.checkLinks(b) }))],
    ['GET', 'links/check', () => library.linkCheck()],
    ['POST', 'links/check/cancel', () => library.cancelLinkCheck()],
    ['GET', 'links/backups', () => library.backupLinks()],
    ['POST', 'links/backups/remove', () => library.removeBackupLinks()],
    ['POST', 'tracks/soundcloud-played', ({ json }) => json().then(library.soundcloudPlayed)],
    ['GET', 'local-copies', ({ q }) => library.localCopies({ next: q.get('next') })],
    ['POST', 'plays', ({ json }) => json().then(library.recordPlays)],
    ['POST', 'artists/art', ({ json }) => json().then(library.artistPictures)],
    ['GET', 'home', ({ q }) => library.home({ tz: q.get('tz') ?? '', check: q.get('check') === '1' })],
    ['GET', 'inbox', () => library.inboxView()],
    ['POST', 'inbox/check', () => library.checkInboxNow()],
    ['POST', 'inbox/apply', ({ json }) => json().then(library.inboxApply)],
    ['POST', 'inbox/dismiss', ({ json }) => json().then(library.inboxDismiss)],
    ['PUT', 'inbox/skip', ({ json }) => json().then(library.setInboxSkip)],
    ['GET', 'stats', ({ q }) => library.stats({ period: q.get('period') ?? 'month', tz: q.get('tz') ?? '' })],
    ['GET', 'plays/spotify', () => library.spotifyHistory()],
    ['POST', 'plays/spotify/preview', ({ json }) => json().then(library.previewSpotifyHistory)],
    ['POST', 'plays/spotify', ({ json }) => json().then(library.importSpotifyHistory)],
    ['DELETE', 'plays/spotify', () => library.removeSpotifyHistory()],
    ['POST', 'local-copies', ({ json }) => json().then((b) => library.setLocalCopies(b))],
    ['POST', 'local-copies/prioritize', ({ json }) => json().then(library.prioritizeCopies)],
    ['GET', 'inspect/local', ({ q }) => library.inspectLocal(q.getAll('path')).then((r) => r[0])],
    ['POST', 'inspect/local', ({ json }) => json().then((b) => library.inspectLocal(b.paths))],
    ['GET', 'inspect/link', ({ q }) => library.inspectLink(q.get('url'))],
    ['POST', 'inspect/existing', ({ json }) => json().then(library.inspectExisting)],
    ['POST', 'inspect/dropped', ({ json }) => json().then(library.matchDropped)],

    ['POST', 'playlists', ({ json }) => json().then(library.createPlaylist)],
    ['POST', 'playlists/delete', ({ json }) => json().then(library.deletePlaylists)],
    ['PATCH', 'playlists/:id', ({ id, json }) => json().then((b) => library.updatePlaylist(id, b))],
    ['POST', 'playlists/:id/add', ({ id, json }) => json().then((b) => library.addToPlaylist(id, b))],
    ['POST', 'playlists/:id/move', ({ id, json }) => json().then((b) => library.moveToPlaylist(id, b))],
    ['PUT', 'playlists/:id/tracks', ({ id, json }) => json().then((b) => library.setEntries(id, b))],
    ['POST', 'playlists/:id/duplicate', ({ id }) => library.duplicatePlaylist(id)],
    ['GET', 'playlists/:id/share', ({ id }) => library.shareView(id)],
    ['POST', 'playlists/:id/share', ({ id, json }) => json().then((b) => library.sharePlaylist(id, b))],
    ['PATCH', 'playlists/:id/share', ({ id, json }) => json().then((b) => library.setShareAuto(id, b))],
    ['DELETE', 'playlists/:id/share', ({ id, q }) => library.unsharePlaylist(id, { forget: q.get('forget') === '1' })],
    ['POST', 'playlists/:id/share/links', ({ id }) => library.findShareLinks(id)],
    ['POST', 'playlists/:id/share/file', async ({ id, res }) => {
      const { name, html } = await library.sharePage(id, 'file');
      const body = Buffer.from(html, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': body.length,
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
      });
      res.end(body);
    }],
    ['GET', 'shares', () => library.sharedPages()],
    ['GET', 'sync', () => library.syncView()],
    ['PUT', 'sync', ({ json }) => json().then(library.syncConfigure)],
    ['GET', 'sync/choices', () => library.syncChoices()],
    ['POST', 'sync/inspect', ({ json }) => json().then(library.syncInspect)],
    ['POST', 'sync/add', ({ json }) => json().then(library.syncAdd)],
    ['POST', 'sync/dismiss', ({ json }) => json().then(library.syncDismiss)],
    ['POST', 'sync/drop', ({ json }) => json().then(library.syncDrop)],
    ['POST', 'sync/push', ({ json }) => json().then(library.syncPush)],
    ['POST', 'sync/decide', ({ json }) => json().then(library.syncDecide)],
    ['POST', 'sync/now', ({ json }) => json().then(library.syncNow)],
    ['GET', 'sync/matches', () => library.syncMatches()],
    ['POST', 'sync/preview', ({ json }) => json().then(library.syncPreview)],
    ['POST', 'sync/enable', ({ json }) => json().then(library.syncEnable)],
    ['POST', 'shares/check', () => library.checkShareStorage()],

    ['POST', 'folders', ({ json }) => json().then(library.createFolder)],
    ['PATCH', 'folders/:id', ({ id, json }) => json().then((b) => library.updateFolder(id, b))],
    ['DELETE', 'folders/:id', ({ id }) => library.deleteFolder(id)],
    ['POST', 'tree/move', ({ json }) => json().then(library.moveItems)],
    ['POST', 'tree/sort', ({ json }) => json().then(library.sortFolder)],

    ['POST', 'autolink/start', ({ json }) => json().then(library.startAutoLink)],
    ['POST', 'spotify/check', ({ json }) => json().then(library.checkSpotify)],
    ['POST', 'tracks/links', ({ json }) => json().then(library.setLinks)],
    ['POST', 'autolink/quiet', ({ json }) => json().then(library.startQuietLink)],
    ['GET', 'autolink/quiet', () => ({ quiet: library.quietLink() })],
    ['GET', 'changes', ({ q }) => library.changes(q.get('since'))],
    ['GET', 'limits', () => library.limits()],
    ['GET', 'autolink/remembered', ({ q }) => library.rememberedIds(q.get('source'))],
    ['GET', 'spotify/search', ({ q }) =>
      library.spotifySearch({ q: q.get('q'), title: q.get('title'), artist: q.get('artist'), album: q.get('album') }),
    ],
    ['GET', 'bandcamp/search', ({ q }) =>
      library.bandcampSearch({ q: q.get('q'), title: q.get('title'), artist: q.get('artist'), album: q.get('album') }),
    ],
    ['GET', 'youtube/search', ({ q }) => library.youtubeSearch({ q: q.get('q'), title: q.get('title'), artist: q.get('artist') })],
    ['GET', 'autolink/review', () => library.reviewAutoLink()],
    ['POST', 'autolink/link', ({ json }) => json().then(library.linkAutoLink)],
    ['POST', 'autolink/discard', () => library.discardAutoLink()],
    ['GET', 'bandcamp/stream', ({ q }) => library.bandcampStream(q.get('url'))],
    ['GET', 'jobs/current', async () => ({ job: await library.job() })],
    ['POST', 'jobs/current/cancel', () => ({ job: library.cancelJob() })],

    ['POST', 'auto-link/preview', ({ json }) => json().then(library.autoLinkPreview)],
    ['POST', 'auto-link/apply', ({ json }) => json().then(library.autoLinkApply)],

    ['PUT', 'auth/password', ({ req, res, json }) => json().then((input) => auth.setPassword(req, res, input))],

    ['GET', 'browse', ({ q }) => library.browse({ scope: q.get('scope'), at: q.get('path'), show: q.get('show') })],
    ['GET', 'local-files', async ({ q }) => ({ files: await library.searchFiles(q.get('q') ?? '') })],
  ].map(([method, pattern, fn]) => ({ method, parts: pattern.split('/'), fn }));

  function match(method, parts) {
    for (const r of routes) {
      if (r.method !== (method === 'HEAD' ? 'GET' : method) || r.parts.length !== parts.length) continue;
      let id;
      if (r.parts.every((p, i) => (p === ':id' ? ((id = parts[i]), true) : p === parts[i]))) return { route: r, id };
    }
    return null;
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    let parts;
    try {
      parts = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    } catch {
      throw new HttpError(400, 'Malformed URL');
    }
    const reading = req.method === 'GET' || req.method === 'HEAD';

    // Signing in and out, and whether you need to, work before you're signed in (auth.js).
    if (parts[0] === 'auth' && parts.length <= 2 && parts[1] !== 'password') {
      if (req.headers['x-playlister'] !== '1') throw new HttpError(403, 'Missing X-Playlister header');
      if (parts.length === 1 && reading) return sendJson(res, 200, await auth.status(req));
      // (A password is a few bytes: anyone can call this, so it reads no more than 4 KB.)
      if (parts[1] === 'login' && req.method === 'POST') return sendJson(res, 200, await auth.login(req, res, await readJson(req, 4096)));
      if (parts[1] === 'logout' && req.method === 'POST') return sendJson(res, 200, auth.logout(req, res));
      throw new HttpError(404, 'Not found');
    }
    // Everything else: only when signed in (with a password), or from this computer (without).
    await auth.check(req);

    // <audio> and <img> elements can't send headers; these only serve what tracks point to.
    if (parts[0] === 'local' && parts.length === 2 && reading) return streamLocal(req, res, parts[1]);
    if (parts[0] === 'music-file' && parts.length === 1 && reading) return streamLocal(req, res, null, await library.musicFile(url.searchParams.get('path')));
    if (parts[0] === 'art' && parts.length === 2 && reading) return sendArt(req, res, await library.localArt(parts[1]));
    if (parts[0] === 'artist-art' && parts.length === 2 && reading) return sendArt(req, res, await library.artistArt(parts[1]));
    // A playlist's shared page, as it would be (opened in a tab of its own: no header either).
    if (parts[0] === 'share-preview' && parts.length === 2 && reading) {
      const { html } = await library.sharePage(parts[1], 'preview');
      const body = Buffer.from(html, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    // Links in the page (artist/album names) open these: they redirect to Spotify.
    if (parts[0] === 'go' && parts[1] === 'spotify' && /^(artist|album)$/.test(parts[2] ?? '') && parts.length === 4 && reading) {
      const url = await library.spotifyPageUrl(parts[3], parts[2]);
      res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (req.headers['x-playlister'] !== '1') throw new HttpError(403, 'Missing X-Playlister header');

    const found = match(req.method, parts);
    if (!found) throw new HttpError(404, 'Not found');
    const result = await found.route.fn({ req, res, id: found.id, q: url.searchParams, json: () => readJson(req) });
    if (!res.headersSent) sendJson(res, req.method === 'POST' && parts.length === 1 ? 201 : 200, result ?? { ok: true });
  }

  async function sendBackup(res, opts = {}) {
    const zip = await library.backupZip({ prefs: opts?.prefs ?? null, includeSecrets: opts?.includeSecrets !== false });
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': zip.byteLength,
      'Content-Disposition': `attachment; filename="${library.backupName()}"`,
      'Cache-Control': 'no-store',
    });
    res.end(Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength));
  }

  /** A local file's cover art, or an artist's picture (images can't send the X-Playlister header either). */
  async function sendArt(req, res, art) {
    if (!art) throw new HttpError(404, 'No picture here');
    const body = await fsp.readFile(art.file).catch(() => null);
    if (!body) throw new HttpError(404, 'No picture here');
    res.writeHead(200, { 'Content-Type': art.type, 'Content-Length': body.length, 'Cache-Control': 'private, max-age=604800' });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  /** A track's local file (by its id), or `given` ({ file }: a music-folder file to preview). */
  async function streamLocal(req, res, id, given = null) {
    const local = given ?? (await library.localFile(id));
    const file = local?.file;
    if (!file) throw new HttpError(404, 'This track has no local file');
    const type = mediaType(file);
    if (!type) throw new HttpError(415, 'Unsupported media type');
    const stat = await fsp.stat(file).catch(() => null);
    if (!stat?.isFile()) throw new HttpError(404, 'Local file not found');

    const size = stat.size;
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    let start = 0;
    let end = size - 1;
    let status = 200;

    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), size - 1);
      } else {
        start = Math.max(0, size - Number(range[2]));
      }
      if (start > end || start >= size) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = Math.max(0, end - start + 1);
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || size === 0) return res.end();
    if (local.copy || given) {
      // Browsers abort range requests all the time while seeking — that's not an error.
      await pipeline(fs.createReadStream(file, { start, end }), res).catch(() => {});
      if (local.copy) library.verifyCopy(local.key);
      return;
    }
    // From the network share (or a local folder): copying waits while it plays, and a whole-file
    // read is saved as it goes by (localcopies.js).
    const saving = library.streamingFromShare(local.key, stat, { whole: start === 0 && end === size - 1 });
    const tap = new Transform({
      transform(chunk, _enc, done) {
        saving.write(chunk);
        done(null, chunk);
      },
    });
    let ok = false;
    await pipeline(fs.createReadStream(file, { start, end }), tap, res)
      .then(() => (ok = true))
      .catch(() => {});
    saving.end(ok);
  }

  async function middleware(req, res, next) {
    if (!req.url?.startsWith('/api/') || req.method === 'OPTIONS') return next();
    try {
      await handle(req, res);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error('[playlister]', err);
      if (res.headersSent) return res.destroy();
      sendJson(res, status, {
        error: status === 500 ? 'Internal server error' : err.message,
        ...(err.login ? { login: true } : {}),
        ...(status !== 500 && err.code ? { code: err.code } : {}),
      });
    }
  }

  return { middleware, library };
}

/**
 * A JSON answer, compressed when it's big enough to matter and the browser takes it: the library
 * (~2 MB for 5,000 tracks) goes as ~280 KB with brotli (https:// pages) or ~380 KB with gzip, which
 * a phone over Tailscale feels. Compressed here and now (~8 ms for the library), not on Node's
 * thread pool, where reads from a slow network share can keep it waiting.
 */
const packed = new Map(); // `${ETag}|${encoding}` → the compressed body (the last few big answers)
function sendJson(res, status, data) {
  let body = Buffer.from(JSON.stringify(data));
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' };
  // A big answer to a GET (the library) carries a fingerprint of itself: the page asks with the one
  // it has (If-None-Match), and when nothing changed gets "304 Not Modified" and no body at all.
  // The browser may keep it too (private: only that browser), and always asks again before using it
  // (no-cache), so opening Playlister again gets a 304 rather than the whole library: on a phone
  // over Tailscale, a fifth of a second.
  if (status === 200 && res.req?.method === 'GET' && body.length > 64 * 1024) {
    headers.ETag = `"${crypto.createHash('sha1').update(body).digest('base64url')}"`;
    headers['Cache-Control'] = 'private, no-cache';
    if (res.req.headers['if-none-match'] === headers.ETag) {
      res.writeHead(304, headers);
      return res.end();
    }
  }
  const accepts = String(res.req?.headers['accept-encoding'] ?? '');
  if (body.length > 2048) {
    const encoding = /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : '';
    // (The same big answer again, say from your other device: compressed once, not each time.)
    const key = headers.ETag && encoding ? `${headers.ETag}|${encoding}` : '';
    const kept = key && packed.get(key);
    if (kept) body = kept;
    else if (encoding === 'br') {
      body = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } });
    } else if (encoding === 'gzip') body = zlib.gzipSync(body, { level: 4 });
    if (key && !kept) {
      packed.set(key, body);
      if (packed.size > 4) packed.delete(packed.keys().next().value);
    }
    if (encoding) headers['Content-Encoding'] = encoding;
  }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers);
  res.end(body);
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit = 5_000_000) {
  const raw = await readBody(req, limit);
  let data;
  try {
    data = JSON.parse(raw.toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'Expected a JSON object');
  return data;
}
