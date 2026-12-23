# The app: the web pages, the MCP at /mcp, the Garmin sync into /data and its ingest, plus the CLIs
# (`node src/garmin/cli.ts login`, `node src/ingest.ts`, `node src/export.ts <zip>`), all run from
# source with their production dependencies; only the browser's scripts are built. The build
# stages run on the build machine's platform (pure JavaScript: no native module), and the last one
# has no RUN: an arm64 image needs no emulation.
FROM --platform=$BUILDPLATFORM node:26.15.0-slim AS builder

RUN npm install --global pnpm@12.28.0

WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# No script runs: `prepare` patches the checkers' TypeScript, which no image needs
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY . .
# The browser's bundle and the public files, into dist/client
RUN pnpm build
# The session's mount point, copied into the image below
RUN mkdir /session

# What the server and the CLIs import, without the build's dependencies
FROM --platform=$BUILDPLATFORM node:26.15.0-slim AS dependencies

RUN npm install --global pnpm@12.28.0

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod --ignore-scripts

FROM node:26.15.0-slim

ENV NODE_ENV=production
# SQLite's localtime (bedtimes in daily_readiness): the user's days, in Paris time
ENV TZ=Europe/Paris
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATA_DIR=/data
# Named after the first data it held; the file's name is kept so a deployed volume is found again
ENV DATABASE_PATH=/data/garmin.db
# The Garmin session's tokens: a volume of their own, never under /data
ENV GARMIN_SESSION_PATH=/session/garmin.json
# The Withings session's tokens, beside it
ENV WITHINGS_SESSION_PATH=/session/withings.json
# The Strava session's tokens, beside them
ENV STRAVA_SESSION_PATH=/session/strava.json
# The app's password's hash, chosen on the first visit (/setup): beside it, never under /data. The
# OAuth database and the settings (/settings) are kept beside it.
ENV PASSWORD_PATH=/session/password

# src/ (with its SQL migrations) and dist/client are resolved from here
WORKDIR /app

COPY --from=dependencies --chown=node:node /app /app
COPY --from=builder --chown=node:node /repo/dist/client /app/dist/client
COPY --from=builder --chown=node:node /repo/src /app/src

# Owned by the app for a fresh volume (a bind mount: chown 1000 it on the host)
COPY --from=builder --chown=node:node --chmod=700 /session /session

USER node

CMD ["node", "src/server/main.ts"]
