# Spotify

Playlister works with Spotify in three separate ways, and only the first is needed:

1. **Playing** Spotify tracks, in Spotify's own embedded player. Uses your Spotify login in the
   browser, nothing else.
2. **The Spotify API key** (optional, free): lets Playlister *search* Spotify's catalog, for the
   in-page Spotify search and *Auto-link Spotify*.
3. **Your Spotify account** (optional, needs the key): lets *Add track* offer the song you're
   playing on Spotify right now.

Imports, covers, lengths and "won't play here" checks work without the key or the account. So does
adding your Spotify listening history to Stats, which comes from a data download you ask Spotify for
(see [Adding your Spotify listening history](user-guide.md#adding-your-spotify-listening-history)).

- [Full tracks or previews](#full-tracks-or-previews)
- [The Spotify API key](#the-spotify-api-key)
- [Your Spotify account](#your-spotify-account)
- [Rate limits](#rate-limits)

## Full tracks or previews

Spotify's embedded player plays **full tracks only for a Spotify Premium account that's logged in
in the same browser**, and only if the player can see that login. Otherwise it plays short previews
(30 seconds or less). That's Spotify's rule; Playlister can't change it.

- **Log in** at [open.spotify.com](https://open.spotify.com) in the browser you use Playlister in.
- **Browsers that block third-party cookies** keep the player from seeing your login, so they get
  previews. In **Brave**, allow cross-site cookies for `localhost` in its Shields (the lion icon).
  Firefox's strict tracking protection can do the same; allow it for the page.
- **Use Playlister at `localhost`** (http://localhost:5173), where those settings live. Opening
  `127.0.0.1` sends you there; 127.0.0.1 is only where Spotify's sign-in returns to.
- **Phones** tend to get previews even with Premium.

**Without Premium**, or when previews are all you get: Playlister notices (the player reports a
length of half a minute or less for a track that's minutes long), carries on from the track's
YouTube, Bandcamp or local version, plays those first from then on, and looks for YouTube versions
of tracks that only have Spotify. A track only Spotify has still plays its preview and moves on. See
[How a source is chosen](sources-and-playback.md#how-a-source-is-chosen). **Settings → Spotify
playback** shows which applies in this browser and lets you set it yourself.

## The Spotify API key

**Optional.** A free Spotify developer app (its *Client ID* and *Client secret*) adds:

- **Search Spotify** without leaving the page (*Add track → Search Spotify…*, a track's *Find on
  Spotify…*, or the *Find* button next to its Spotify link), with a preview player;
- **Auto-link Spotify** for a whole playlist or your library at once (you review the matches);
- **more cover choices** in *Choose cover…*;
- **Add what you're playing** on Spotify, once you also [connect your account](#your-spotify-account).

The welcome screen offers it (*Set up Spotify…*), it's in **Settings → Spotify API**, and Playlister
asks the first time you use one of these, with these steps:

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and log in with
   your Spotify account (free accounts work). Accept the developer terms the first time.
2. **Create app**: any name and description; **Redirect URI** `http://127.0.0.1:5173/` (press *Add*;
   it's where Spotify sends you back if you connect your account); tick **Web API**; agree and
   **Save**.
3. In the app's **Settings**, copy the **Client ID**, then **View client secret** and copy the
   **Client secret**.
4. Paste both into Playlister and press **Connect**. They're checked with Spotify right away.

The key is only used to search Spotify's catalog (the client-credentials flow, which has no access
to any account). It's stored in `data/settings.json` on this computer, never sent to the page, and
included in backups unless you untick that. You can put it in `.env` instead
(`SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`).

## Your Spotify account

To have *Add track* offer the song you're playing on Spotify (or the last one you played), connect
your account too: right after you save the key, or *Add track → Add what you're playing on
Spotify…*, or **Settings → Spotify API → Connect your Spotify account**. The key alone isn't enough:
it can't see any account.

- Spotify's own page asks you to allow it. Playlister asks **only** to see what you're playing,
  what you played recently, and your playlists (it reads only the one named *Playlister*, for the
  [inbox](user-guide.md#home-and-the-inbox)); it can't change anything in your account. (If you
  connected before it asked for playlists, it still reads a public *Playlister* playlist; if
  Spotify refuses, Home asks you to connect again.)
- Spotify then sends you back to `http://127.0.0.1:<port>/`, which must be a Redirect URI in your
  Spotify app (step 2 above). Playlister on another computer (a server)? Open it there through an
  SSH tunnel to connect, once: `ssh -L 4173:127.0.0.1:4173 <server>`, then `http://127.0.0.1:4173`
  (see [Running Playlister in Docker → Spotify](docker.md#spotify)).
- The sign-in is kept in `data/settings.json` (left out of backups along with the key when you
  untick that). *Disconnect* removes it.
- While your Spotify app is in development mode, Spotify only lets accounts listed under its *User
  Management* sign in; your own usually is.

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
