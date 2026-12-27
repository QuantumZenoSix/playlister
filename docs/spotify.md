# Spotify

Playlister works with Spotify in three separate ways, and only the first is needed:

1. **Playing** Spotify tracks: through your Spotify account (full tracks in any browser, phones
   too, with Premium; needs 2 and 3), or else in Spotify's own embedded player, which uses your
   Spotify login in the browser, nothing else.
2. **The Spotify API key** (optional; free, but Spotify only lets **Premium** accounts make one):
   lets Playlister *search* Spotify's catalog, for the in-page Spotify search and *Auto-link
   Spotify*.
3. **Your Spotify account** (optional, needs the key): lets *Add track* offer the song you're
   playing on Spotify right now, fills Home's [inbox](user-guide.md#home-and-the-inbox), and plays
   full tracks through your account.

Imports, covers, lengths and "won't play here" checks work without the key or the account. So does
adding your Spotify listening history to Stats, which comes from a data download you ask Spotify for
(see [Adding your Spotify listening history](user-guide.md#adding-your-spotify-listening-history)).

- [Where you need Spotify Premium](#where-you-need-spotify-premium)
- [Full tracks or previews](#full-tracks-or-previews)
- [The Spotify API key](#the-spotify-api-key)
- [Your Spotify account](#your-spotify-account)
- [Rate limits](#rate-limits)

## Where you need Spotify Premium

| What | Spotify Premium? |
| --- | --- |
| Importing your Spotify export, your listening history in Stats | No |
| Covers, lengths, "won't play here" checks | No |
| YouTube, Bandcamp, SoundCloud and your own files | No: they're not Spotify |
| Spotify tracks in Spotify's embedded player | For **full** tracks, logged in to Spotify in the same browser; previews (30 seconds or less) otherwise |
| **Full tracks through your Spotify account** (any browser, phones too) | **Yes**, for the account you connect |
| **The Spotify API key** (search Spotify, *Auto-link Spotify*, more covers) | **Yes**, for the account that makes the app: Spotify's rule for personal apps since February 2026. If Premium lapses, the app stops working until it's back |
| **Connecting your Spotify account** (*Add what you're playing*, Home's inbox) | **Yes**, for the app's owner: it goes through that same app |
| **[Spotify Sync](spotify-sync.md)** (your playlists the same here and on Spotify) | **Yes**, for the app's owner: it goes through your account, connected through that app |

So without Premium, Playlister still does everything with your playlists and plays everything
else in full; Spotify tracks play as previews, and Playlister plays their other versions first
(below).

## Full tracks or previews

**Through your Spotify account** (the surest way, and the only one that works on a phone): with
[your account connected](#your-spotify-account), Spotify tracks play in full in any browser you
open Playlister in, phones included, for a **Premium** account. The page becomes a Spotify player of
its own (*Playlister*, or *Playlister (phone)*, in Spotify's list of your devices: Spotify's Web
Playback SDK), and Playlister starts each track on it. As anywhere with Spotify, playing here stops
what your account was playing elsewhere. **Settings → Playback → Spotify in this browser** says
whether it's working here, and turns it off for that browser. If it can't play here (no Premium, or
a browser without the copy protection Spotify needs), it says why, and Spotify's embedded player
takes over. Browsers only let a page make sound after a tap or a click on it: if a track waits,
press ▶.

**On your phone (or any other device), open Playlister with `https://`.** Spotify's tracks are
copy-protected, and browsers only allow that on `https://` pages, and on the computer Playlister
runs on (`localhost`): opened with `http://` from your phone, it's previews again. Over Tailscale,
`tailscale serve` gives Playlister an `https://` address in one command (open it by the full
MagicDNS name): [A home lab with Tailscale](docker.md#a-home-lab-with-tailscale).

**In Spotify's embedded player** (your account not connected, or connected before Playlister asked
to play, or turned off in this browser): it plays **full tracks only for a Spotify Premium account
that's logged in in the same browser**, and only if the player can see that login. Otherwise it
plays short previews (30 seconds or less). That's Spotify's rule; Playlister can't change it.

- **Log in** at [open.spotify.com](https://open.spotify.com) in the browser you use Playlister in.
- **Browsers that block third-party cookies** keep the player from seeing your login, so they get
  previews. In **Brave**, allow cross-site cookies for `localhost` in its Shields (the lion icon).
  Firefox's strict tracking protection can do the same; allow it for the page.
- **Use Playlister at `localhost`** (http://localhost:4173), where those settings live. Opening
  `127.0.0.1` sends you there; 127.0.0.1 is only where Spotify's sign-in returns to.
- **Phones** tend to get previews even with Premium: there, play through your account (above),
  with Playlister opened with `https://`.

**Without Premium**, or when previews are all you get: Playlister notices (the player reports a
length of half a minute or less for a track that's minutes long), carries on from the track's
YouTube, Bandcamp, SoundCloud or local version, plays those first from then on, and looks for YouTube versions
of tracks that only have Spotify. A track only Spotify has still plays its preview and moves on. See
[How a source is chosen](sources-and-playback.md#how-a-source-is-chosen). **Settings → Spotify
playback** shows which applies in this browser and lets you set it yourself.

## The Spotify API key

**Optional.** A Spotify developer app (its *Client ID* and *Client secret*) adds the following. It's
free, but **only a Spotify Premium account can make one** and keep it working (Spotify's rule
since February 2026).

- **Search Spotify** without leaving the page (*Add track → Search Spotify…*, a track's *Find on
  Spotify…*, or the *Find* button next to its Spotify link), with a preview player;
- **Auto-link Spotify** for a whole playlist or your library at once (you review the matches);
- **more cover choices** in *Choose cover…*;
- **Add what you're playing** on Spotify, once you also [connect your account](#your-spotify-account).

The welcome screen offers it (*Set up Spotify…*), it's in **Settings → Spotify API**, and Playlister
asks the first time you use one of these, with these steps:

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and log in with
   your Spotify account: a **Premium** one. Accept the developer terms the first time.
2. **Create app**: any name and description; **Redirect URI** `http://127.0.0.1:4173/` (press *Add*;
   it's where Spotify sends you back if you connect your account); tick **Web API**; agree and
   **Save**. (An app made for an older Playlister, whose `npm run dev` used port 5173, has
   `http://127.0.0.1:5173/`: add the 4173 one in its *Settings*.)
3. In the app's **Settings**, copy the **Client ID**, then **View client secret** and copy the
   **Client secret**.
4. Paste both into Playlister and press **Connect**. They're checked with Spotify right away.

The key is only used to search Spotify's catalog (the client-credentials flow, which has no access
to any account). It's stored in `data/settings.json` on this computer (only there: it's set in
Settings, not `.env`), never sent to the page, and included in backups with their credentials
unless you turn off *Include credentials*.

## Your Spotify account

To play full tracks through your account, to have *Add track* offer the song you're playing on
Spotify (or the last one you played), and for Home's inbox, connect your account too: right after
you save the key, or *Add track → Add what you're playing on Spotify…*, or **Settings → Spotify API
→ Connect your Spotify account**. The key alone isn't enough: it can't see any account.

- Spotify's own page asks you to allow it. Playlister asks to see what you're playing, what you
  played recently, and your playlists (it reads the one named *Playlister*, for the
  [inbox](user-guide.md#home-and-the-inbox), and those you sync), to change your playlists (only
  those you sync: [Spotify Sync](spotify-sync.md)), and to play: to stream, and to start a track on
  its own player. It changes nothing else in your account. (Connected before Spotify Sync? It asks
  you to connect again when you turn it on.) (Connected before it asked to play?
  Settings says so: *Connect again*, on the computer Playlister runs on. Connected before it asked
  for playlists, it still reads a public *Playlister* playlist; if Spotify refuses, Home asks you to
  connect again.)
- For full tracks, the page gets short-lived access tokens (an hour at most) for Spotify's player;
  your Spotify app's secret and the long-term sign-in stay on the server. Each track that starts
  is one request to Spotify's API; pausing, seeking and the volume make none.
- Spotify then sends you back to `http://127.0.0.1:<port>/`, which must be a Redirect URI in your
  Spotify app (step 2 above). Playlister on another computer (a server)? Open it there through an
  SSH tunnel to connect, once: `ssh -L 4173:127.0.0.1:4173 <server>`, then `http://127.0.0.1:4173`
  (see [Running Playlister in Docker → Spotify](docker.md#spotify)).
- The sign-in is kept in `data/settings.json` (left out of backups along with the key when you
  turn *Include credentials* off). *Disconnect account* (Settings → Spotify API) removes it; *Remove key* removes the key and, with it, the account's connection.
- Your Spotify app is a *personal* one (Spotify's word since December 2026; *development mode*
  before): only you and up to five accounts listed under its *User Management* can use it, and its
  owner must have Premium (if it lapses, the app stops working until it's back). The other
  accounts needn't have Premium to connect, but each needs it to play full tracks.

## Rate limits

Spotify limits how often an app may use its API, and an app that keeps asking anyway can be told
to wait **up to a day**. Playlister stays clear of that:

- all Spotify searches are **spaced out**, about 150 a minute at most, and spaced further apart for
  a while after any "slow down";
- when Spotify does ask for a wait, nothing asks it again until the wait is over, even after a
  restart (the wait is remembered in `data/.cache/limits.json`);
- a wait of over half an hour doesn't stall an auto-link: it uses the results remembered from
  earlier searches, leaves the rest ("6 not searched yet") and tells you when to auto-link again.

This only affects **searching**. Playing Spotify tracks, imports and playability checks carry on as
usual. (Those checks, which also bring lengths and covers, go through Spotify's public player pages
instead, about 2 a second; if Spotify asks them to slow down too, they pause, for a minute and then
longer each time, up to half an hour, and carry on by themselves.)
