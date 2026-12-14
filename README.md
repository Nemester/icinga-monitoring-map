# Icinga Monitoring Map

Draw a logical system topology (proxy → backend → database …) on a canvas, bind
each box and each connection to an Icinga 2 host or service, and watch it light
up green / yellow / red with live monitoring state.

![Live view of the demo map: two critical backends, an unreachable cache, the problem list on the right](docs/images/live-view.png)

## Status: first release

Version 1.0.0 is the first public release. It is in use, but it has not yet been
run in many different environments, so expect rough edges.

**Feedback is welcome**: bug reports, ideas, questions, or a note that it works
(or doesn't) with your Icinga setup. Please open an issue in this repository.
For security problems, see [SECURITY.md](SECURITY.md) instead.

## Built with AI

This project was created with the help of AI: much of the code, tests and
documentation were written with an AI coding assistant (Claude Code by
Anthropic), directed by the maintainer. The code is covered by unit, API and
end-to-end tests, but please review it as you would any third-party software
before you put it in front of your monitoring.

## Features

- **Editor**: palette, drag & drop, connections, groups and text labels, binding
  picker with autocomplete, live status while editing, undo/redo, copy/paste
  across maps, align and distribute, conflict detection on save.
- **Live view**: status colors plus badges (color is never the only signal),
  muted acknowledged/downtime problems, dashed borders for soft states,
  tooltips with plugin output, click-through to Icinga Web.
- **Problem list** beside the map: every non-OK object, worst and unhandled
  first; click one to zoom to it.
- **Impact highlighting**: nodes that depend on something that is down get an
  orange halo, and the tooltip names the cause.
- **Drill-down maps**: a node, group or label can open another map (service
  overview → detail map), with a back button.
- **Kiosk mode** for wall displays, with map rotation and an optional problem list.
- **Version history**: every save is kept with author and change summary;
  preview, download or restore any version.
- **Live updates** from Icinga's event stream (about one second), with polling
  as fallback. **Read-only** towards Icinga.
- **Operations**: `/api/metrics` for Prometheus, `/api/health`, versioned
  database migrations, Docker image, basic auth or reverse-proxy SSO.
- **Mock mode**: runs without Icinga, with two linked demo maps.

| Editor                                                                       | Kiosk mode, dark theme                                                            |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| ![Editor with the property panel and binding picker](docs/images/editor.png) | ![Kiosk mode in the dark theme with the problem list](docs/images/kiosk-dark.png) |

## Quick start (mock mode)

Requirements: Node.js 22.13 or later (24 recommended).

```sh
npm install
npm run dev
```

Open <http://localhost:5173>. Without a `.env` file the app starts in mock mode,
creates the demo maps _Demo web application_ and _Demo data tier_, and changes a
few states every 20 seconds.

Force a state (mock mode only), for example to see a connection go red:

```sh
curl -X POST localhost:3000/api/mock/state -H 'content-type: application/json' \
  -d '{"key":"backend01!db-connection","state":"critical","output":"Connection refused"}'
```

## Run it in production

```sh
cp .env.example .env    # set ICINGA_URL, ICINGA_USER, ICINGA_PASSWORD, …
docker compose up -d --build
```

Prebuilt multi-arch images (amd64, arm64) are published with every release;
see the operations guide. Or without Docker: `npm ci && npm run build && npm start`. The app listens on
port 3000 and stores maps in one SQLite file.

The [operations guide](docs/operations.md) covers the Icinga API user, all
settings, authentication, the reverse proxy, monitoring the app, backups and
upgrades.

## Documentation

| Document                                 | For                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------- |
| [User guide](docs/user-guide.md)         | Drawing maps, bindings, live view, problem list, impact, kiosk mode |
| [Operations guide](docs/operations.md)   | Installing, configuring, securing, monitoring and upgrading the app |
| [Development guide](docs/development.md) | Architecture, project layout, API, tests, adding a migration        |
| [Design decisions](docs/decisions.md)    | Why things are the way they are (D-1 … D-42)                        |
| [Backlog](docs/backlog.md)               | Ideas for later                                                     |

## Scripts

| Command                                                | What it does                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `npm run dev`                                          | Server (port 3000, auto-reload) + Vite dev server (port 5173) + shared types (watch) |
| `npm run build`                                        | Builds shared types, server and frontend                                             |
| `npm start`                                            | Runs the built app on one port                                                       |
| `npm test`                                             | Unit and API tests (Vitest; in-memory SQLite; stubbed Icinga API)                    |
| `npm run test:e2e`                                     | Playwright tests in Chromium and Firefox against the built app                       |
| `npm run lint`                                         | ESLint + Prettier check                                                              |
| `npm run typecheck`                                    | TypeScript check of all packages                                                     |
| `npm run check:secrets`                                | Fails if credentials ended up in the built frontend                                  |
| `npm run docs:screenshots`                             | Regenerates the images in `docs/images` from the built app                           |
| `npm run maps:import -- --url http://host:3000 *.json` | Imports several maps into a running app and keeps the drill-down links between them  |

## Limitations

- No writes to Icinga, no notifications, no real-time collaborative editing
  (concurrent saves are detected, not merged), no geographic maps or auto-layout.
- One process with one SQLite file: no clustering or high availability.

## License

[MIT](LICENSE)
