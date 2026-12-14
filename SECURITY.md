# Security policy

## Supported versions

Only the latest release gets security fixes.

## Reporting a vulnerability

Please report vulnerabilities privately through the repository's
**Security → Report a vulnerability** form (GitHub private vulnerability
reporting), not in a public issue. Include the version, your configuration
(`AUTH_MODE`, reverse proxy, `HTTPS`) and steps to reproduce.

Once a fix is released, the advisory is published with credit to the reporter,
unless you prefer not to be named.

## Scope and design notes

- The app only reads from Icinga; its API user needs no write permissions
  (see the [operations guide](docs/operations.md)).
- With `AUTH_MODE=none` the app does no authentication at all and must sit
  behind an authenticating reverse proxy.
- Basic auth sends passwords with every request: serve the app over HTTPS.
