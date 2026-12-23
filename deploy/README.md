# Health on a VPS

Moves Health from the Mac (launchd's `com.health.app` on :3100, run from this checkout with
`data/` and `.tokens/`) to a VPS, so it answers from anywhere, all the time. Three scripts run from
the Mac, over ssh only (nothing goes through a third party):

| Script                                 | Does                                                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy/bootstrap.sh <host>`           | installs Docker, rsync, cron and ufw; makes `/opt/health` with `data/`, `session/` (uid 1000, 0700) and `backups/`; the nightly backup; the firewall |
| `deploy/push-data.sh [--final] <host>` | copies `data/` (incremental), a consistent snapshot of each SQLite database, the password and, with `--final`, the live tokens                       |
| `deploy/deploy.sh [--build] <host>`    | sends the config, pulls CI's image (or builds it on the VPS), starts it, waits until healthy, shows the revision, rolls back if not                  |

Each takes `--dry-run`, which prints what it would do and runs nothing (no ssh, no database
opened). Run any of them again whenever you like: each step only does what is missing.
`deploy/backup.sh` runs on the VPS (cron, 03:30, and before each deploy).

## Public or Tailscale-only

- **Public (the default, recommended):** Caddy serves `https://DOMAIN` with a Let's Encrypt
  certificate. Ports 80 and 443 are open, and the app's own port never is. Health's password guards
  every page, the MCP and the API, with a login throttle per client address. **Claude's connector
  (claude.ai) needs this**: it calls the MCP from Anthropic's servers, which can't reach a tailnet.
- **Tailscale-only:** no public port at all. Your devices reach `https://<machine>.<tailnet>.ts.net`
  through `tailscale serve`. Safer for health data, but only devices on your tailnet can use it, so
  claude.ai's connector can't (Tailscale Funnel would make it public again). See
  [Tailscale-only](#tailscale-only) below.

## What you need

- A VPS with stock **Ubuntu 24.04 or Debian 12**, amd64 or arm64, with **≥ 1 GB RAM** (the app
  uses about 100–300 MB, Caddy about 15 MB) and about **5 GB of disk** (the map tiles are 3.2 GB).
  `deploy.sh --build` builds on the VPS instead of pulling: the build peaks around 1.1 GB, so that
  needs ≥ 2 GB of RAM, or 1 GB plus 2 GB of swap.
- **ssh to it with a key**, as a user with `sudo` that asks for no password (Ubuntu's cloud images
  do this). On Debian, logged in as root, `apt install sudo` first. Put it in `~/.ssh/config`, e.g.
  `Host health-vps` with its `HostName`, `User` and `Port`. The examples below use `health-vps`.
- **A domain name** (public variant): an `A` record for `DOMAIN` (e.g. `health.example.com`) set to
  the VPS's IPv4, and an `AAAA` record if it has IPv6. Check with `dig +short health.example.com`
  before the first deploy, because Caddy asks Let's Encrypt for the certificate at its first start.

## 1. The image

Every push to `main` that passes CI builds `ghcr.io/<owner>/health:latest` (and `:<sha>`) for
linux/amd64 and linux/arm64 (`.github/workflows/ci.yml`); `compose.yaml` names
`ghcr.io/vafanassieff/health:latest`, and `IMAGE` in `.env` names another (a fork's).

1. On GitHub, in the repository's **Actions** tab, check that workflows are enabled.
2. After the first green run, find the package under the owner's profile → **Packages** →
   `health`. It is **private** by default. Either:
   - keep it private, and log the VPS in once with a classic personal access token that has only
     `read:packages`: `ssh -t health-vps sudo docker login ghcr.io -u <owner>`, then paste the
     token at the prompt (it stays out of your shell history and out of any file in this repo), or
   - make it public (Package settings → Change visibility). The image holds code only, no data.

Without CI, `deploy.sh --build` builds on the VPS from a clone of the repository (public, so no
credentials needed). Mind the RAM above.

## 2. The settings

```sh
cp deploy/.env.example deploy/.env
chmod 600 deploy/.env
```

Fill in `DOMAIN` and `ACME_EMAIL`. Keep `COMPOSE_PROFILES=public`, or empty it for Tailscale-only.
`deploy/.env` stays on the Mac (`.gitignore` covers it); `deploy.sh` copies it to the VPS. The
Withings app's id and secret come from `withings.env` at the root of this checkout, the file
launchd's server reads: `push-data.sh` copies it to `/opt/health/withings.env` (0600, root). The
Strava app's (`STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`) the same way, from `strava.env`.

## 3. Bootstrap

```sh
deploy/bootstrap.sh --dry-run health-vps   # what it would run
deploy/bootstrap.sh health-vps
```

ufw then allows only SSH (on the port sshd really listens on, read with `sshd -T`) plus, if
public, 80/tcp, 443/tcp and 443/udp. Docker publishes its ports past ufw, so the app's port is kept
off the internet by its bind to `127.0.0.1` in `compose.yaml`, not by ufw.

## 4. Push the data (the Mac keeps running)

```sh
deploy/push-data.sh --dry-run health-vps
deploy/push-data.sh health-vps
```

The first run moves `data/terrain` (2.9 GB) and `data/ortho` (290 MB); later runs only send what
changed. What it sends:

- `data/` except `garmin.db`, its `-wal`/`-shm` and `server.log`, with `--delete`, so the VPS
  mirrors the Mac;
- `garmin.db` and `.tokens/auth.db` (the MCP's OAuth grants) as `sqlite3 .backup` snapshots.
  Copying a live SQLite file plus its WAL can tear. A snapshot is taken in one transaction, turned
  into a single file, and passes `PRAGMA integrity_check` before it leaves the Mac. On the VPS it
  replaces the old file only after any stale `-wal`/`-shm` beside it is deleted (replaying another
  database's WAL would corrupt it);
- `.tokens/password` (and `logged-out`), so the VPS never offers `/setup` to a stranger;
- `withings.env` and `strava.env`.

Why a snapshot rather than letting the VPS rebuild `garmin.db` with `pnpm ingest --rebuild`?
Everything in it is rebuilt from `data/` except `sync_runs`, the sync history `/garmin` shows. The
snapshot keeps that history, needs no rebuild at first boot, and is checked before it is sent.
One side effect: macOS's rsync keeps modification times to the second only, so the VPS's first
ingest reads every file again once (a few seconds, and harmless).

It refuses to run while the VPS's app runs (rsync `--delete` under a live writer would destroy its
files), and for good once the cut-over is done (the VPS then owns the data).

The live tokens (`garmin.json`, `withings.json`, `strava.json`) only go with `--final`, at the
cut-over.

## 5. First deploy (a test: no tokens yet, so nothing syncs)

```sh
deploy/deploy.sh --dry-run health-vps
deploy/deploy.sh health-vps
```

Then check, from anywhere:

```sh
curl -sI https://health.example.com/healthz          # 200, strict-transport-security
curl -s https://health.example.com/.well-known/oauth-protected-resource/mcp
# {"resource":"https://health.example.com/mcp","authorization_servers":["https://health.example.com"],…}
```

Log in at `https://health.example.com` with the Mac's password. Without the tokens the Garmin and
Withings syncs wait. **Don't log anything on the VPS yet** (meals, caffeine, notes): the cut-over's
push replaces its `data/`. Then stop it for the cut-over:

```sh
ssh health-vps sudo docker compose --project-directory /opt/health stop app
```

## 6. Cut-over

The Mac's server and the VPS must never sync at the same time. Garmin and Withings each hand out a
new refresh token at every refresh, and the old one stops working: two instances refreshing in turn
log each other out, and each writes `data/` without the other's files. So the Mac stops first, for
good, and only then do the tokens move.

1. **Stop and disable the Mac's server.** `bootout` stops it. `disable` keeps launchd from loading
   it again at the next login (the plist has `RunAtLoad` and `KeepAlive`):

   ```sh
   launchctl bootout gui/$(id -u)/com.health.app
   launchctl disable gui/$(id -u)/com.health.app
   ```

2. **The final push.** It refuses unless the job is unloaded and disabled and nothing answers on
   :3100. It also sends the live tokens and marks the VPS as the owner of the data
   (`/opt/health/.cut-over`):

   ```sh
   deploy/push-data.sh --final health-vps
   ```

3. **Start the VPS:** `deploy/deploy.sh health-vps`.
4. **Check the syncs** on `https://health.example.com/garmin`: Garmin connected, a sync run that
   ends OK (hit "sync now" rather than waiting for the 3-hour loop), Withings connected.
5. **Withings' callback:** in the developer app on
   [developer.withings.com](https://developer.withings.com/dashboard/), set the callback to
   `https://health.example.com/withings/callback` (exactly what `/garmin` shows). The tokens you
   copied keep working without it; you need it the next time you click "Connecter Withings". The
   same for Strava: the callback domain of its API application
   ([strava.com/settings/api](https://www.strava.com/settings/api)) becomes `health.example.com`.
6. **Claude's connector:** the MCP's address changed, and OAuth grants are bound to it. In Claude,
   remove the old connector, then add `https://health.example.com/mcp` and approve it on Health's
   consent page.

### If Garmin asks for a new login

Copying `garmin.json` carries the session over, so the VPS shouldn't need to log in. Garmin may
still challenge a login, or refuse a refresh, coming from a datacenter's address. If `/garmin`
says the session is gone, log in again there: email, password, then the MFA code Garmin sends
(email or app). The CLI does the same:
`ssh -t health-vps sudo docker compose --project-directory /opt/health exec app node src/garmin/cli.ts login`.
If Garmin keeps refusing the VPS's address, the Tailscale-only variant on a home machine, or a VPS
provider whose ranges aren't flagged, are the ways out.

## Updating

Push to `main`, wait for CI, then:

```sh
deploy/deploy.sh health-vps          # or --build, from the repository's checkout on the VPS
```

`deploy.sh` sends `compose.yaml`, the `Caddyfile`, `backup.sh` and `.env` each time. Compose
recreates a container whose settings changed, but a Caddyfile edit alone needs
`ssh health-vps sudo docker compose --project-directory /opt/health exec caddy caddy reload --config /etc/caddy/Caddyfile`.

It backs up first (the migrations run at boot, so this backup is the way back across a schema
change), pulls, starts, and waits up to 3 minutes for the healthcheck. If the new image isn't
healthy, it starts the previous image again (by its ID, retagged `health-app:rollback`) and exits

1. The next successful `deploy.sh` replaces it.

## Backups

`/opt/health/backup.sh` runs every night at 03:30 (`/etc/cron.d/health-backup`, log in
`/opt/health/backups/backup.log`) and before each deploy. It writes
`/opt/health/backups/health-<date>.tar.gz` (0600) and keeps 14 days (`KEEP_DAYS`). The archive holds:

- `garmin.db` and `auth.db` as snapshots made by the running app's container (node:sqlite's
  `backup()`, checked with `integrity_check`, run as uid 1000 so no root-owned `-shm` is ever left
  beside the live database);
- `data/` without `terrain/`, `ortho/` and `demos/`: the map tiles are downloaded again from IGN,
  by the race and activity pages, and the exercises' animations from Garmin by the session player;
- `session/` (the password, the tokens), `.env`, `withings.env` and `strava.env`.

`backup.sh --dry-run` prints what it would do. The backups live on the same disk: copy them
elsewhere from time to time, e.g. to the Mac:

```sh
rsync -rltz --rsync-path='sudo rsync' health-vps:/opt/health/backups/ ~/health-backups/
```

### Restore

On the VPS:

```sh
cd /opt/health
sudo docker compose stop app
sudo mv data data.before-restore && sudo mv session session.before-restore
sudo tar -xzf backups/health-<date>.tar.gz -C /opt/health
sudo rm -f data/garmin.db-wal data/garmin.db-shm session/auth.db-wal session/auth.db-shm
sudo chown -R 1000:1000 data session && sudo chmod -R u=rwX,go= data session
sudo docker compose up -d
```

Once `/garmin` looks right, delete the `*.before-restore` directories. The archive's Garmin,
Withings and Strava tokens may be older than the last refresh, and a refresh token works once: if
`/garmin` shows one logged out, log in again there. (The tiles weren't in the
backup: move `data.before-restore/terrain` and `ortho` back if you still have them.)

## Tailscale-only

1. In `deploy/.env`, set `COMPOSE_PROFILES=` (empty), then run `deploy/bootstrap.sh`: ufw allows
   SSH only, and Caddy doesn't run.
2. On the VPS, install Tailscale and log in:
   `curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up`. Enable HTTPS
   certificates for the tailnet in Tailscale's admin console (DNS → HTTPS Certificates).
3. Serve the app on the tailnet: `sudo tailscale serve --bg 3000`. It proxies
   `https://<machine>.<tailnet>.ts.net` to the app's loopback port.
4. Push the data, deploy and cut over as above, with `https://<machine>.<tailnet>.ts.net` wherever
   the steps say `https://health.example.com`.
5. Check that the app sees the tailnet's name. Its OAuth addresses and its cookie come from the
   `Host` header, so this must answer `https://<machine>.<tailnet>.ts.net/mcp`, not a `127.0.0.1`
   address:

   ```sh
   curl -s https://<machine>.<tailnet>.ts.net/.well-known/oauth-protected-resource/mcp
   ```

You can then close SSH to the internet too: allow it on the tailnet only
(`sudo ufw allow in on tailscale0 to any port 22`, or sshd's own port, then delete the public SSH
rule), after checking
you can still log in through Tailscale.

## Why the app can trust what Caddy forwards

Health reads two headers (`src/server/request.ts`):

- **`Host`** builds its public origin: the OAuth metadata, the MCP's resource URL, the redirects,
  and whether the cookie is `Secure`. Caddy only serves the `DOMAIN` site. A request with another
  `Host` (or another TLS name) never reaches the app, and the app never reads `X-Forwarded-Host`
  nor `-Proto`. So the origin is always `https://DOMAIN`.
- **The last `X-Forwarded-For` address** keys the login throttle. Caddy drops a client's own
  `X-Forwarded-For` (no `trusted_proxies`) and sends the address it saw, so a client can't
  rotate it to escape the throttle.

Both were checked against this Caddyfile with an echo server in the app's place: a forged
`X-Forwarded-For: 6.6.6.6` arrived as the real peer only, and `Host: evil.test` (over TLS for
`DOMAIN`) got Caddy's empty answer, never the upstream. The app's port is bound to `127.0.0.1`, so
nothing reaches it except through Caddy (or `tailscale serve`).

## Going back to the Mac

Stop the VPS app (`docker compose stop app`), pull its `data/` and `session/` back into the Mac's
`data/` and `.tokens/` (rsync from the VPS, using the snapshots from `backup.sh` for the
databases), then `launchctl enable gui/$(id -u)/com.health.app` and
`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.health.app.plist`. Never both at
once.
