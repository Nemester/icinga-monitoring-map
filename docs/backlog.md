# Backlog

Ideas for after v1, roughly by area. Items already done are listed at the end.
Within each area the first items are the most valuable.

## Production readiness

- **Single sign-on.** OIDC or LDAP login instead of shared basic-auth accounts,
  with editor/viewer roles mapped from groups. (`AUTH_USER_HEADER` already covers
  the "SSO at the reverse proxy" case for author names.)
- **Shareable read-only links.** Signed, revocable links so a wall display can
  show a map without a login.
- **Postgres support.** Only needed when several app instances must share one
  database; SQLite is fine for a single instance.

## Editor

- **Bulk binding.** Pick a host group or a pattern such as `db*` and create one
  node per matching host (optionally laid out in a grid).
- **Edge routing options.** Right-angle (orthogonal) edges and manual bend
  points for busy maps.
- **Nested groups** (data centre → rack → host). Currently groups cannot be
  nested (D-8).

## Live view

- **Status of linked maps.** A drill-down node without its own binding could
  show the worst state of the map it opens (map-in-map rollup, like NagVis).
  Needs the server to watch the linked map's objects too.
- **Problem list filters.** Hide handled problems, or show only one state.
- **Sound or browser notification on new criticals** for unattended wall
  displays. Needs care: notifications are a v1 non-goal and Icinga already
  alerts.

## Quality

- **CI against a real Icinga 2** in a container, in addition to the HTTP stub.

## Done

- Versioned schema migrations (D-36).
- Drill-down maps (D-37), problem list and impact highlighting (D-38, D-40).
- Prometheus metrics endpoint (D-39).
- E2e tests in Firefox (Edge is Chromium); Docker image build and smoke test in CI.
- Live updates via Icinga's `/v1/events` stream (D-28).
- Map version history with author, change summary, preview and restore (D-26).
- Copy/paste, duplicate, select all, align and distribute (D-30, D-31).
