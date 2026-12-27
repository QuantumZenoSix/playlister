# FAQ

### Is Playlister a replacement for Spotify? Should I cancel my subscription?

No. Playlister isn't a streaming service and doesn't try to be one. It's an **extension** of the
services you use: a place where your playlists can also hold what those services can't (tracks
that aren't on Spotify, videos that aren't on YouTube Music, your own files) and where you choose
which service plays each track. Spotify tracks play through Spotify, under your Spotify account; if
you rely on Spotify's full tracks, you still need Spotify Premium.

### Will it help me find new music?

No, and that's on purpose. Playlister is for playing the music you already know you want: your
playlists, unified across Spotify, YouTube, Bandcamp, SoundCloud and your own files. There are no
recommendations, charts or radio; your streaming services are much better at discovery.

### Can it find live versions, demos or remixes of a song?

Yes: *Other versions* (the player's **Versions**, or a track's menu) looks in your music folder, on
Spotify (with the API key), Bandcamp and YouTube for live recordings, acoustic versions, demos,
alternate takes, remixes and remasters of the song, by the same artist. Hear them in the window and
add any to the playlist as a track of its own. See [Other versions of a
song](user-guide.md#other-versions-of-a-song). (It isn't discovery: it finds versions of songs you
already have.)

### Do I need Spotify Premium?

Not for Playlister itself: your playlists, imports, Stats, YouTube, Bandcamp, SoundCloud and your own files
all work without it. You need it for three things, all Spotify's rules:

- **Full Spotify tracks**, in Spotify's embedded player or through your connected account (which
  also works on phones). Without Premium, Spotify plays short previews; Playlister notices that
  and plays the track's YouTube, Bandcamp, SoundCloud or local version first instead, and looks for YouTube
  versions of tracks that only have Spotify.
- **The Spotify API key** (searching Spotify, *Auto-link Spotify*): since February 2026, only a
  Premium account can make and keep a Spotify developer app.
- **Connecting your Spotify account** (*Add what you're playing*, Home's inbox), which goes through
  that app.

The full list: [Where you need Spotify Premium](spotify.md#where-you-need-spotify-premium).

### Does Playlister remove ads or unlock paid features?

No. Spotify and YouTube play in their own official players, which behave exactly as they do
anywhere else: YouTube may show ads, Spotify gives previews without Premium. Playlister doesn't
block, skip or work around any of that.

### Does it download music?

No. Nothing is downloaded, ripped or converted. Spotify, YouTube and SoundCloud stream in their own
players, Bandcamp streams come from Bandcamp, and local files are your own files, played from your disk.

### Can I use it without Spotify at all?

Yes. Start from scratch on the welcome screen and build playlists from your own files, YouTube,
Bandcamp and SoundCloud. Spotify is just one of the sources.

### What happens when a song disappears from Spotify, or isn't available in my country?

Its Spotify icon is struck through (hover for the reason) and it plays from its other sources. If it
has none, opening its playlist looks for it on YouTube, and you can find another Spotify version
with *Find a playable version on Spotify…*. The original link is kept.

### Why is a track's YouTube icon crossed out?

Its video won't play outside youtube.com: the owner turned that off, or the video was removed or
made private. The track plays from its other sources instead. Click the icon to find a playable
video (an official "Topic" upload usually is), paste another link, or watch it on YouTube itself.

### A link changed by itself. Why?

It had stopped working (a video taken down, a Bandcamp page gone, a file renamed), and Playlister
found one that works: from another copy of the same song in your library, a clear match on that
service, or the file under its new name. Home's *Broken links* lists each one, with the old link
and when it happened. See [Links that stop working](sources-and-playback.md#links-that-stop-working).

### YouTube says "Sign in to confirm you're not a bot"

That's YouTube distrusting the network's address, usually a VPN. Signing in elsewhere doesn't help
the embedded player. Turn the VPN off, switch to another VPN server, or leave Playlister's browser
(and Playlister itself) out of the VPN with your VPN's split tunneling. Meanwhile Playlister skips
such videos after about 10 seconds and plays the track's other sources first; see
[Sources and playback](sources-and-playback.md#youtube).

### Why YouTube, and not YouTube Music?

YouTube has everything YouTube Music has, plus what it doesn't: live recordings, fan uploads, rare
and out-of-print records, full-album videos. Any YouTube video can be a track's source. (If you
want YouTube Music links too, add a `youtube_music` column to `tracks.csv`; they open in YouTube
Music.)

### Does it work with SoundCloud?

Yes: SoundCloud tracks play in SoundCloud's own embedded player, like YouTube's, with no account or
key. Paste a track's link (or add a whole set). What it can't do is search SoundCloud or auto-link
it: that needs SoundCloud's API, whose keys only Artist Pro accounts can get, and whose terms rule
out apps that mix SoundCloud with other services. So Playlister stays off the API and plays
SoundCloud the way any site that embeds a track does. Tracks for SoundCloud Go+ listeners only play a
30-second preview outside SoundCloud. See [SoundCloud](sources-and-playback.md#soundcloud).

### Does it work with Apple Music, Tidal or Deezer?

Not as a player. You can keep their links on tracks (add a column of that name to `tracks.csv`;
they open on that service), and you can send your playlists to any of them through
[TuneMyMusic](user-guide.md#moving-playlists-to-another-service-tunemymusic).

### Do changes in Playlister go back to my Spotify playlists?

Only with [Spotify Sync](spotify-sync.md) on: then the playlists you sync are kept the same here
and on Spotify, both ways (tracks Spotify doesn't have stay here). Otherwise Playlister never
changes anything in your Spotify account. To take playlists to another service, use
[TuneMyMusic](user-guide.md#moving-playlists-to-another-service-tunemymusic). To bring in
playlists you've added to on Spotify since without syncing, [import a newer
export](user-guide.md#importing-a-newer-spotify-export): it only adds.

### Can I share a playlist with someone who doesn't have Playlister?

Yes: a playlist's **Share** button makes it a web page that plays its tracks (from YouTube,
SoundCloud or Spotify) and links to where they're online, at an address you send them. It goes to
a storage bucket of yours, set up once, or download the page as a file instead. See
[Sharing a playlist](sharing.md).

### Can I use it on my phone?

Yes. On a phone it works like a music app: tap a track to play it (or swipe it to the right to
queue it), swipe the mini player for the next or previous track or drag its dot to seek, open the
player full screen and swipe its cover, swipe to the right for the sidebar, and press and hold a
track, a playlist or a folder for its options ([On a phone](user-guide.md#on-a-phone)). Playlister itself
runs on a computer (yours, a home server or a NAS) and, until it has a **password**, only answers
that computer. Set one (*Settings → Password*), then open it from your phone on your network, or
from anywhere over a private network like Tailscale: [Running Playlister in Docker](docker.md)
covers both, with or without Docker, and [Security](data-and-privacy.md#security) what to know first.
Spotify tracks play in full on a phone through your Spotify account (connected in Settings, with
Premium), as long as the phone opens Playlister with `https://` (over Tailscale, `tailscale serve`
does it: [A home lab with Tailscale](docker.md#a-home-lab-with-tailscale)); Spotify's embedded player only gives previews there.

### Where's my data, and who can see it?

In the `data/` folder, as plain CSV files on your computer. There's no account and no server of
ours. What Playlister sends to Spotify, YouTube, Bandcamp and Apple Music, and when, is listed in
[What leaves your computer](data-and-privacy.md#what-leaves-your-computer).

### Why is something slow, or "waiting"?

Services sometimes ask apps to slow down. Playlister then waits, says so ("YouTube asked to slow
down · resumes in 20 s") and carries on by itself. See [When a service says "too many
requests"](sources-and-playback.md#when-a-service-says-too-many-requests).
