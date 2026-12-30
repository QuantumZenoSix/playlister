# Playlister in a container: the built page and its server (vite preview), on port 4173 (Vite's
# default for it): the same port as `npm start` and `npm run dev`, so one Spotify Redirect URI
# (http://127.0.0.1:4173/) does for all.
#
#   docker build -t playlister .
#   docker run -d -p 4173:4173 -e PLAYLISTER_PASSWORD='…' \
#     -v "$PWD/data:/data" -v "$HOME/Music:/music:ro" \
#     -e PLAYLISTER_HOST_MUSIC="$HOME/Music" -e PLAYLISTER_HOST_DATA="$PWD/data" playlister
#   (The last two: those folders as they are on your computer, so Playlister shows them so.)
#
# Or `docker compose up -d` (compose.yaml). More in docs/docker.md.
FROM node:22-alpine

# yt-dlp: what Playlister falls back on when YouTube's search page doesn't answer. Only its core
# (searching needs no ffmpeg, which the full package brings: ~500 MB). Leave it out with
# --build-arg YTDLP=false (it brings Python along).
ARG YTDLP=true
RUN if [ "$YTDLP" = "true" ]; then apk add --no-cache yt-dlp-core; fi

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Vite bundles its config into node_modules/.vite-temp when it starts: writable by whichever user
# the server runs as (node, uid 1000, unless you pick another with --user / `user:`).
RUN npm run build \
  && mkdir -p /data /music /files node_modules/.vite node_modules/.vite-temp \
  && chown node:node /data \
  && chmod 1777 node_modules/.vite node_modules/.vite-temp

# The library lives in /data (mount it), your music in /music (mount it, read-only is fine).
# PLAYLISTER_MUSIC_MOUNT says so: /music is the music folder here, and a music folder chosen outside
# the container (running without Docker, a backup from another computer) that isn't here means it.
# HOST=0.0.0.0 listens beyond the container; Playlister itself still only answers other addresses
# once it has a password (PLAYLISTER_PASSWORD, or Settings → Password), or with PLAYLISTER_OPEN=1.
# UV_THREADPOOL_SIZE: Node does file work on 4 threads by default, and a read from a slow network
# share holds one for as long as it takes (a folder scan holds three for most of a minute): with
# more, the library, its settings and the page's files aren't kept waiting behind the share.
ENV DATA_DIR=/data \
    PLAYLISTER_MUSIC_MOUNT=/music \
    PLAYLISTER_FILES_MOUNT=/files \
    HOST=0.0.0.0 \
    UV_THREADPOOL_SIZE=16
USER node
EXPOSE 4173
VOLUME ["/data"]
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s \
  CMD wget -qO /dev/null --header 'X-Playlister: 1' http://127.0.0.1:4173/api/auth || exit 1
# (node, not npx: npx wants a home folder, which a --user without one lacks)
CMD ["node", "node_modules/vite/bin/vite.js", "preview", "--port", "4173", "--strictPort"]
