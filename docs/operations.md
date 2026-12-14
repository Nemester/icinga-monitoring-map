# Operations guide

How to install, configure, secure, monitor and upgrade the Icinga Monitoring Map.
For using the app, see the [user guide](user-guide.md).

## Overview

```
Browser ──HTTP/SSE──▶ Monitoring Map (Node.js, one process) ──HTTPS──▶ Icinga 2 API (:5665)
                              │
                              └── SQLite file (maps, versions)
```

- One Node.js process serves the frontend, the REST API and the live updates
  (Server-Sent Events). Browsers never talk to Icinga.
- The app only **reads** from Icinga: `objects/query` for states and the
  `/v1/events` stream for change notifications.
- It watches only objects on maps that someone is currently viewing. One shared
  poller serves all viewers.

## Requirements

- Node.js 22.13 or later (24 recommended), or Docker. SQLite is built into
  Node.js; there is no native module to compile.
- An Icinga 2 API endpoint reachable from the app (usually port 5665).
- About 100 MB RAM. The database is a single SQLite file that stays small (maps
  plus up to `MAP_VERSION_LIMIT` versions each).

## 1. Create a read-only Icinga API user

On the Icinga 2 master, for example in `/etc/icinga2/conf.d/api-users.conf`:

```
object ApiUser "icinga-monitoring-map" {
  password = "change-me"
  permissions = [
    "objects/query/Host", "objects/query/Service",
    // live updates via the event stream (optional, see below)
    "events/CheckResult", "events/StateChange",
    "events/AcknowledgementSet", "events/AcknowledgementCleared",
    "events/DowntimeStarted", "events/DowntimeRemoved",
  ]
}
```

Optionally add `"status/query"` so `/api/health` can show the Icinga version.
Without the `events/*` permissions the app logs a warning and polls instead.
Reload Icinga 2 with `systemctl reload icinga2`.

For TLS verification, copy the CA that signed the Icinga API certificate
(`/var/lib/icinga2/certs/ca.crt` on the master) to the app host.

## 2. Install

### Docker with the prebuilt image (recommended)

Each release is published as a multi-arch image (`linux/amd64`,
`linux/arm64`) to the GitHub container registry, tagged with its version and
`latest`:

```yaml
# docker-compose.yml
services:
  icinga-monitoring-map:
    image: ghcr.io/<owner>/icinga-monitoring-map:1.0.0
    ports:
      - '3000:3000'
    env_file: .env
    volumes:
      - icinga-monitoring-map-data:/data
    restart: unless-stopped

volumes:
  icinga-monitoring-map-data:
```

```sh
cp .env.example .env      # edit, see "Configuration"
docker compose pull && docker compose up -d
```

To publish images to your own registry instead, see
[Releasing an image](development.md#releasing-an-image).

### Docker, built from source

```sh
git clone <repository-url> icinga-monitoring-map
cd icinga-monitoring-map
cp .env.example .env      # edit, see "Configuration"
docker compose up -d --build
```

The container listens on port 3000 (change with `PORT` in `.env`), runs as the
non-root `node` user and keeps its database in the `icinga-monitoring-map-data` volume
(`/data/icinga-monitoring-map.sqlite`). To use a CA file, mount it and point `ICINGA_CA_FILE`
at it:

```yaml
# docker-compose.override.yml
services:
  icinga-monitoring-map:
    volumes:
      - /etc/ssl/icinga-ca.crt:/certs/icinga-ca.crt:ro
    environment:
      ICINGA_CA_FILE: /certs/icinga-ca.crt
```

### Without Docker (systemd)

```sh
npm ci
npm run build
npm prune --omit=dev
```

```ini
# /etc/systemd/system/icinga-monitoring-map.service
[Unit]
Description=Icinga Monitoring Map
After=network-online.target

[Service]
User=icinga-monitoring-map
WorkingDirectory=/opt/icinga-monitoring-map
EnvironmentFile=/opt/icinga-monitoring-map/.env
ExecStart=/usr/bin/node apps/server/dist/index.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

The `.env` file in the working directory is also read on start-up, so
`EnvironmentFile` is optional.

## 3. Configuration

All settings are environment variables (or a `.env` file in the working
directory). Invalid or missing required values stop the app with a clear
message. Without `ICINGA_URL` the app runs in **mock mode** with demo data.

| Variable                          | Default                                      | Meaning                                                                                     |
| --------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `PORT`                            | `3000`                                       | HTTP port                                                                                   |
| `DATABASE_PATH`                   | `./data/icinga-monitoring-map.sqlite`        | SQLite file; the directory is created if missing                                            |
| `ICINGA_MODE`                     | `mock` if `ICINGA_URL` is unset, else `real` | `real` or `mock`                                                                            |
| `ICINGA_URL`                      | –                                            | e.g. `https://icinga.example.com:5665`                                                      |
| `ICINGA_USER` / `ICINGA_PASSWORD` | –                                            | The API user above                                                                          |
| `ICINGA_CA_FILE`                  | –                                            | CA certificate for TLS verification                                                         |
| `ICINGA_INSECURE_TLS`             | `false`                                      | Skip TLS verification (testing only; logs a warning)                                        |
| `ICINGA_WEB_URL`                  | –                                            | Base URL for click-through (Icinga DB Web: `/icingadb/host?name=…`)                         |
| `POLL_INTERVAL_SEC`               | `15`                                         | Status poll interval                                                                        |
| `STALE_AFTER_SEC`                 | `3 × POLL_INTERVAL_SEC`                      | When data counts as stale                                                                   |
| `ICINGA_EVENTS`                   | `true`                                       | Use Icinga's `/v1/events` stream for live updates                                           |
| `EVENTS_FALLBACK_POLL_SEC`        | `300`                                        | Full poll interval while the event stream is connected                                      |
| `AUTH_MODE`                       | `none`                                       | `none` (behind an authenticating reverse proxy) or `basic`                                  |
| `EDITOR_USER` / `EDITOR_PASSWORD` | –                                            | Basic-auth editor account (required with `basic`)                                           |
| `VIEWER_USER` / `VIEWER_PASSWORD` | –                                            | Optional basic-auth read-only account                                                       |
| `AUTH_USER_HEADER`                | –                                            | With `AUTH_MODE=none`: header with the user name set by your proxy, e.g. `X-Forwarded-User` |
| `MAP_VERSION_LIMIT`               | `200`                                        | Versions kept per map (oldest are pruned)                                                   |
| `MOCK_FLIP_INTERVAL_SEC`          | `20`                                         | Mock mode: how often a random state changes                                                 |
| `LOG_LEVEL`                       | `info`                                       | pino log level (`debug`, `info`, `warn`, `error`)                                           |
| `HTTPS`                           | `true`                                       | Browsers reach the app over HTTPS. Set `false` when serving it over plain HTTP (see below)  |

### Live updates

With `ICINGA_EVENTS=true` the app subscribes to Icinga's event stream and
re-fetches just the objects an event mentions, so changes show within about a
second (the view header shows **● Live**). A full poll still runs every
`EVENTS_FALLBACK_POLL_SEC` as a safety net. If the stream drops, the app
reconnects with backoff (1–30 s) and polls every `POLL_INTERVAL_SEC` meanwhile.
On 401/403 (missing `events/*` permission) it polls and retries the stream every
5 minutes.

### Plain HTTP

By default the app assumes browsers reach it over HTTPS, usually through a TLS
reverse proxy: its Content Security Policy tells browsers to upgrade requests to
`https://`, and it sends HSTS. Served over plain HTTP, the page then stays
blank because the browser cannot load the scripts. Set `HTTPS=false` for plain
HTTP, for example on a trusted internal network. Basic-auth passwords then
travel unencrypted, so prefer a TLS proxy wherever possible.

## 4. Authentication

- **`AUTH_MODE=none`**: everybody who reaches the app may edit. Put it behind a
  reverse proxy that authenticates users (SSO). Set `AUTH_USER_HEADER` to the
  header your proxy fills with the user name, and the version history shows
  who changed what. The header is only trusted when this setting is present, so
  make sure clients cannot reach the app without the proxy.
- **`AUTH_MODE=basic`**: the browser asks for a login. The editor account may do
  everything; the viewer account may only view (write endpoints and the editor
  return 403). Only `/api/health` is public. Use HTTPS in front of it, since basic
  auth sends the password with every request.

State-changing API requests from other origins are rejected (CSRF protection),
and the app sends the usual security headers (helmet).

## 5. Reverse proxy

Live updates use Server-Sent Events on `/api/maps/<id>/status/stream`. The
proxy must not buffer them and must allow long-lived connections. The app sends
`X-Accel-Buffering: no`, which nginx honours. Example for nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    # SSE: long-lived, unbuffered
    proxy_read_timeout 1h;
    proxy_buffering off;
}
```

The app sends a heartbeat every 25 seconds, so idle timeouts above that are
enough.

## 6. Monitoring the app

### Health

`GET /api/health` (no login needed) returns `{"status":"ok", "icinga": {"ok": true, …}}`.
The Docker image uses it as its `HEALTHCHECK`. An Icinga check:

```
object Service "icinga-monitoring-map-health" {
  host_name = "app01"
  check_command = "http"
  vars.http_uri = "/api/health"
  vars.http_port = 3000
  vars.http_string = "\"icinga\":{\"ok\":true"
}
```

### Prometheus metrics

`GET /api/metrics` returns the app's own metrics in the Prometheus text format.
It needs the same login as the rest of the app (a viewer account is enough).

| Metric                                                        | Type    | Meaning                                       |
| ------------------------------------------------------------- | ------- | --------------------------------------------- |
| `icinga_monitoring_map_info{version,mode}`                    | gauge   | Always 1; app version and `real`/`mock`       |
| `icinga_monitoring_map_uptime_seconds`                        | gauge   | Seconds since start                           |
| `icinga_monitoring_map_maps`                                  | gauge   | Stored maps                                   |
| `icinga_monitoring_map_icinga_up`                             | gauge   | 1 if the last Icinga request succeeded        |
| `icinga_monitoring_map_icinga_last_success_timestamp_seconds` | gauge   | Unix time of the last success (0 = never)     |
| `icinga_monitoring_map_status_stale`                          | gauge   | 1 if viewers see stale data                   |
| `icinga_monitoring_map_event_stream_connected`                | gauge   | 1 while the event stream is connected         |
| `icinga_monitoring_map_icinga_requests_total{result}`         | counter | Status requests to Icinga, `ok` / `error`     |
| `icinga_monitoring_map_icinga_request_seconds_total`          | counter | Time spent in those requests                  |
| `icinga_monitoring_map_icinga_events_total`                   | counter | Object changes received from the event stream |
| `icinga_monitoring_map_viewers`                               | gauge   | Connected live views                          |
| `icinga_monitoring_map_watched_maps`                          | gauge   | Maps with at least one viewer                 |
| `icinga_monitoring_map_cached_objects`                        | gauge   | Icinga objects in the status cache            |

```yaml
# prometheus.yml
scrape_configs:
  - job_name: icinga-monitoring-map
    metrics_path: /api/metrics
    static_configs:
      - targets: ['app01:3000']
    basic_auth: # only with AUTH_MODE=basic
      username: viewer
      password: change-me
```

Useful alerts: `icinga_monitoring_map_icinga_up == 0` for 5 minutes,
`icinga_monitoring_map_status_stale == 1`, and the error rate
`rate(icinga_monitoring_map_icinga_requests_total{result="error"}[5m])`. The average request
time is
`rate(icinga_monitoring_map_icinga_request_seconds_total[5m]) / rate(icinga_monitoring_map_icinga_requests_total[5m])`.

## 7. Backups

Everything lives in the SQLite file at `DATABASE_PATH` (plus `-wal`/`-shm` files
while the app runs). Back it up while the app is running with SQLite's online
backup:

```sh
sqlite3 /data/icinga-monitoring-map.sqlite ".backup '/backup/icinga-monitoring-map-$(date +%F).sqlite'"
# Docker:
docker compose exec icinga-monitoring-map node -e "
  new (require('node:sqlite').DatabaseSync)('/data/icinga-monitoring-map.sqlite')
    .exec(\"VACUUM INTO '/data/backup.sqlite'\")"
```

Copying the file alone while the app writes can produce a broken copy. You can
also export single maps as JSON from the map list; the version history keeps
earlier states of every map.

## 8. Upgrades

1. Back up the database (see above).
2. `git pull`, then `docker compose up -d --build` (or `npm ci && npm run build`
   and restart the service).
3. On start-up the app applies pending **schema migrations** in order, each in
   its own transaction, and records them in the `schema_migrations` table.
   Databases created by version 0.1 (before migrations existed) are adopted
   automatically.

If a migration fails, the app does not start and the database stays at the
previous migration. Restore the backup to go back to the old version.

### Upgrading from the "Icinga Topology Map" name

The app used to be called _Icinga Topology Map_ (`topomap`). After the rename:

- **Database**: the default file is now `icinga-monitoring-map.sqlite`. If only
  the old `topomap.sqlite` exists in the same directory, the app keeps using it
  and logs a warning. Rename the file (with the app stopped) to silence it.
- **Docker volume**: `docker-compose.yml` now uses the volume
  `icinga-monitoring-map-data`. To keep an existing `topomap-data` volume, set
  it as `external` with its old name in a `docker-compose.override.yml`, or
  copy its contents into the new volume.
- **Prometheus**: metrics are now prefixed `icinga_monitoring_map_` instead of
  `topomap_`. Update dashboards and alert rules.
- **Browser settings** (theme, problem list, impact, clipboard) are stored
  under new keys and start from their defaults once.

## Troubleshooting

| Symptom                                      | Check                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Everything grey and hatched, "stale" banner  | `GET /api/health`: Icinga unreachable, wrong password, or TLS error. The log names the reason.       |
| Elements show "not found"                    | The bound host/service does not exist in Icinga (typo, renamed). The problem list lists all of them. |
| No **● Live**, only "Updated … ago"          | The API user lacks `events/*` permissions, or `ICINGA_EVENTS=false`. The log says which.             |
| Live view stops updating behind the proxy    | SSE buffered or cut: see "Reverse proxy".                                                            |
| Click on a node does nothing                 | `ICINGA_WEB_URL` not set (and the node has no map link).                                             |
| `ICINGA_CA_FILE: file not found` at start-up | Path is relative to the working directory, or the file is not mounted into the container.            |
