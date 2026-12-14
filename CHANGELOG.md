# Changelog

All notable changes. Versions follow [semantic versioning](https://semver.org/).

## 1.0.0 – 2026-11-15

First public release.

- Map editor, live view, kiosk mode, version history, problem list, impact
  highlighting and drill-down maps (see the [README](README.md) for the full
  feature list).
- Live updates from Icinga's event stream, with polling as fallback.
- SQLite on Node's built-in `node:sqlite`; requires **Node.js 22.13 or later**.
- `HTTPS=false` setting for serving the app over plain HTTP (D-42).
- Prometheus metrics at `/api/metrics`, versioned database migrations.
- Multi-arch container images (`linux/amd64`, `linux/arm64`), published to
  GitHub Container Registry by the `release` CI job on version tags.
- `npm run maps:import` imports several maps and keeps the drill-down links
  between them.
