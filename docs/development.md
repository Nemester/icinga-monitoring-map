# Development guide

Architecture, code layout, API and tests. Design choices are explained in
[decisions.md](decisions.md).

## Getting started

```sh
npm install
npx playwright install chromium firefox   # once, for the e2e tests
npm run dev                               # http://localhost:5173 (mock mode)
```

Before pushing: `npm run lint && npm run typecheck && npm test && npm run build && npm run test:e2e`.
CI (`.github/workflows/ci.yml`) runs the same on Node 22 and 24, plus a
multi-arch Docker build with a smoke test.

## Stack

| Layer    | Technology                                                                      |
| -------- | ------------------------------------------------------------------------------- |
| Shared   | TypeScript types inferred from zod 4 schemas, status helpers                    |
| Server   | Node 22.13+, Express 5, Sequelize 6 on `node:sqlite`, pino, undici (Icinga TLS) |
| Frontend | React 19, React Flow (`@xyflow/react`) 12, React Router 7, Vite 8, plain CSS    |
| Tests    | Vitest + supertest (unit/API), Playwright (e2e, Chromium + Firefox)             |

## Project layout

```
packages/shared/src     types, zod schemas, constants, status and util helpers (server + browser)
apps/server/src
  index.ts              bootstrap: config, DB, services, poller, HTTP server, shutdown
  container.ts          hand-wired constructor injection (also used by the API tests)
  app.ts                Express app: middleware, routes, static frontend, error handler
  config.ts             env parsing and validation (zod)
  db.ts migrations.ts   open SQLite, run schema migrations
  sqliteDriver.ts       sqlite3-compatible adapter for Sequelize over node:sqlite (D-41)
  models/               Sequelize models (Map, MapNode, MapEdge, MapVersion)
  services/             MapService, StatusService, LookupService, mapDiff, metrics,
                        icinga/ (RealIcingaService, MockIcingaService, normalise)
  controllers/          Health (+ metrics), Map, Icinga, Status (SSE), Mock
  routes/               URL + method + middleware → controller method
  middleware/           auth, sameOrigin (CSRF), validate (zod), errorHandler
apps/server/demo        demo maps (imported on first start in mock mode)
apps/web/src
  pages/                MapList, MapEditor, MapView (view and editor are lazy-loaded)
  components/           canvas nodes/edges, panels, tooltip, problem list, icons
  hooks/                config, status stream (SSE), undo history, theme, editor
                        shortcuts, selection actions, unsaved-changes guard, …
  lib/                  pure logic: flow conversion, groups, clipboard, arrange,
                        problems, impact, format (titles, labels), storage
  api/client.ts         the only place that calls the backend
e2e/                    Playwright tests
scripts/                check-secrets.mjs, screenshots.mjs, import-maps.mjs, release-image.sh
docs/                   guides, decisions, backlog, images
```

Dependencies flow one way: routes → controllers → services → models. Only the
`IcingaService` implementations talk to Icinga, only services use Sequelize,
and the frontend talks to the backend only through `api/client.ts`. Logic that
can be tested without React lives in `apps/web/src/lib`; helpers that both the
server and the browser need live in `packages/shared`.

Errors: services and middleware throw an `AppError` subclass (`errors.ts`);
`middleware/errorHandler.ts` is the only place that writes error responses
(`{ error: { code, message, details? } }`).

## How status gets to the browser

1. A browser opens `GET /api/maps/:id/status/stream` (SSE).
2. `StatusService.subscribe` loads the map's bindings, fetches anything not
   fresh, registers the client and sends a `snapshot`.
3. **Events**: `RealIcingaService` keeps one `/v1/events` stream open. An event
   only says _which_ object changed; the service batches keys for 250 ms and
   re-fetches exactly those objects (D-28).
4. **Polling**: one shared poller fetches the union of all watched objects
   every `POLL_INTERVAL_SEC`, or every `EVENTS_FALLBACK_POLL_SEC` while the
   stream is connected.
5. After each fetch, `pushChanges` sends each map's subscribers only the keys
   whose status changed (`status` event). `meta` carries staleness and
   live/polling state; `mapchanged` tells open views to reload after a save.
6. In the browser, `useStatusStream` keeps a `StatusMap`; nodes and edges read
   it through `StatusContext`. The live view derives the problem list
   (`lib/problems.ts`) and impact (`lib/impact.ts`) from the same map.

Status keys: `host`, `host!service`, or `host!*` for a host including all its
services (worst state wins, D-5).

## API

All under `/api`, JSON, errors as `{ "error": { "code", "message" } }`.

| Method | Path                                  | Purpose                                                        | Role   |
| ------ | ------------------------------------- | -------------------------------------------------------------- | ------ |
| GET    | `/health`                             | App + provider health                                          | none   |
| GET    | `/config`                             | UI config (mode, poll interval, Icinga Web URL, canEdit)       | viewer |
| GET    | `/metrics`                            | Prometheus metrics of the app (D-39)                           | viewer |
| GET    | `/maps`                               | Map summaries with worst state                                 | viewer |
| POST   | `/maps`                               | Create (`{name, description?}`) or import (full map JSON)      | editor |
| GET    | `/maps/:id`                           | Full map                                                       | viewer |
| PUT    | `/maps/:id`                           | Replace map; `updatedAt` must match, else 409                  | editor |
| DELETE | `/maps/:id`                           | Delete map                                                     | editor |
| POST   | `/maps/:id/duplicate`                 | Copy with new ids and "(copy)" suffix                          | editor |
| GET    | `/maps/:id/export`                    | Download JSON                                                  | viewer |
| GET    | `/maps/:id/versions`                  | Version history (newest first, without snapshots)              | viewer |
| GET    | `/maps/:id/versions/:version`         | One version incl. the full map snapshot                        | viewer |
| POST   | `/maps/:id/versions/:version/restore` | Restore (`{updatedAt}` as loaded; 409 on mismatch)             | editor |
| GET    | `/maps/:id/status`                    | Status snapshot                                                | viewer |
| GET    | `/maps/:id/status/stream`             | SSE: `snapshot`, `status`, `meta` (incl. `live`), `mapchanged` | viewer |
| POST   | `/status/query`                       | Status of arbitrary bindings (editor live preview, D-6)        | editor |
| GET    | `/icinga/hosts?q=`                    | Host search (max 50)                                           | editor |
| GET    | `/icinga/services?host=&q=`           | Services of a host (max 50)                                    | editor |
| POST   | `/mock/state`                         | Force a state (mock mode only)                                 | editor |

The map document (`TopoMap`, `schemaVersion: 1`) is defined in
`packages/shared/src/schemas.ts`. Nodes have `kind` (`object`, `group`,
`label`), `position`, optional `size`, `parentId` (group), `binding` and
`linkMapId` (drill-down target). Edges have `source`, `target`, `binding`,
`label`, `style` and `arrow`.

## Tests

| Suite             | Command            | What                                                                                                                                        |
| ----------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared` | `npm test`         | Severity order, aggregation, status keys                                                                                                    |
| `apps/server`     | `npm test`         | Services, migrations, API (supertest), auth/CSRF, metrics, real Icinga client against an HTTP(S) stub incl. TLS and the event stream        |
| `apps/web`        | `npm test`         | Pure frontend logic: flow conversion, groups, clipboard, arrange, problems, impact                                                          |
| `e2e/`            | `npm run test:e2e` | The built app in Chromium and Firefox: editing, saving, conflicts, live states, history, clipboard, problem list, impact, drill-down, touch |

- Server tests use an in-memory SQLite database and either the mock provider
  or a stub of the Icinga HTTP API (`apps/server/test/icingaStub.ts`); nothing
  needs a real Icinga.
- The e2e suite starts the built server in mock mode on port 3997 with a fresh
  temporary database. Tests force states through `POST /api/mock/state` and set
  them back to `ok` afterwards. Run one test with
  `npx playwright test -g "drill-down" --project chromium`.

## Adding a database migration

The schema is owned by `apps/server/src/migrations.ts`, not by
`sequelize.sync()` (D-36).

1. Append a migration with the next id, e.g. `003-edge-waypoints`. Never change
   a migration that has been released.
2. Write plain SQLite statements, and use the transaction passed in
   (`{ transaction: t }`).
3. Update the Sequelize model in `models/index.ts` to match.
4. Add a test to `apps/server/test/migrations.test.ts`: at least that an
   existing database is upgraded with its data intact.

## Releasing an image

1. Raise `version` in `package.json`, add the release to `CHANGELOG.md` and
   commit.
2. Tag and push: `git tag v1.2.3 && git push --tags`. On GitHub the `release`
   job in `.github/workflows/ci.yml` builds the image for `linux/amd64` and
   `linux/arm64`, smoke-tests it and pushes it to
   `ghcr.io/<owner>/icinga-monitoring-map` as `:1.2.3` and `:latest`.

Without CI, or for another registry, `scripts/release-image.sh` does the same
from a workstation with Podman or Docker:

```sh
podman login registry.example.com
REGISTRY=registry.example.com/myorg scripts/release-image.sh
# plain-HTTP registry (podman): TLS_VERIFY=false
# other platforms: PLATFORMS=linux/amd64,linux/arm64,linux/arm/v7
```

It refuses to run on uncommitted changes, so every image matches a commit
(recorded in the `org.opencontainers.image.revision` label).

Multi-arch builds need no emulation: only the build stage runs commands, on
the build machine's own architecture, and its output is plain JavaScript (SQLite
comes with Node.js, D-41). The runtime stage only copies files onto the
`node:24-alpine` base image of each platform.

## Screenshots

`npm run build && npm run docs:screenshots` regenerates `docs/images/*.png`
from the built app in mock mode with a throwaway database. Update the script
(`scripts/screenshots.mjs`) when the UI changes.
