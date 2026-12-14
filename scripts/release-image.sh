#!/usr/bin/env bash
# Builds the container image for several platforms, smoke-tests it and pushes
# it to a registry as :<version from package.json> and :latest.
#
#   REGISTRY=registry.example.com/myorg scripts/release-image.sh
#
# Environment:
#   REGISTRY    registry and namespace (required), e.g. ghcr.io/myorg
#   PLATFORMS   default linux/amd64,linux/arm64
#   TLS_VERIFY  false for a registry served over plain HTTP (podman only;
#               Docker needs the registry under insecure-registries instead)
#   SMOKE_PORT  local port for the smoke test, default 3993
#
# Uses podman if installed, else docker buildx. Log in to the registry first.
# No emulation (QEMU) is needed: only the platform-independent build stage
# runs commands, on the machine's own architecture (see Dockerfile).
set -euo pipefail
cd "$(dirname "$0")/.."

REGISTRY=${REGISTRY:?set REGISTRY, e.g. ghcr.io/myorg}
PLATFORMS=${PLATFORMS:-linux/amd64,linux/arm64}
TLS_VERIFY=${TLS_VERIFY:-true}
PORT=${SMOKE_PORT:-3993}
NAME=icinga-monitoring-map
VERSION=$(node -p "require('./package.json').version")
REVISION=$(git rev-parse HEAD)
IMAGE="$REGISTRY/$NAME"
BASE_IMAGE=$(sed -n 's/^ARG RUNTIME_IMAGE=//p' Dockerfile) # node:24-alpine
LABELS=(--label "org.opencontainers.image.version=$VERSION" --label "org.opencontainers.image.revision=$REVISION")

if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree is not clean; commit first so the image matches a commit." >&2
  exit 1
fi

if command -v podman >/dev/null; then
  ENGINE=podman
else
  ENGINE=docker
fi
LOCAL="localhost/$NAME:smoke-$$"
LIST="$NAME-release-$$"
BUILT=()
CONTAINER="$NAME-smoke-$$"
cleanup() {
  "$ENGINE" rm -f "$CONTAINER" >/dev/null 2>&1 || true
  "$ENGINE" rmi "$LOCAL" >/dev/null 2>&1 || true
  if [ "$ENGINE" = podman ]; then
    podman manifest rm "$LIST" >/dev/null 2>&1 || true
    for tag in "${BUILT[@]}"; do podman rmi "$tag" >/dev/null 2>&1 || true; done
  fi
}
trap cleanup EXIT

echo "==> Building $IMAGE:$VERSION ($(git rev-parse --short HEAD)) for $PLATFORMS with $ENGINE"
if [ "$ENGINE" = podman ]; then
  podman manifest create "$LIST" >/dev/null
  # podman 4.x does not resolve the runtime base image per --platform (the
  # local node:24-alpine tag holds one architecture, and a multi-platform
  # --manifest build keeps only the last platform). So each platform is built
  # on its own, from the base image's platform-specific digest.
  BASE_LIST=$(podman manifest inspect "docker.io/library/$BASE_IMAGE")
  base_for() { # os/arch[/variant] -> docker.io/library/node:24-alpine@sha256:...
    node -e '
      const [os, arch, variant] = process.argv[1].split("/");
      const m = JSON.parse(process.argv[2]).manifests.find((x) =>
        x.platform.os === os && x.platform.architecture === arch && (!variant || x.platform.variant === variant));
      if (!m) { console.error("no " + process.argv[1] + " variant of " + process.argv[3]); process.exit(1); }
      console.log("docker.io/library/" + process.argv[3] + "@" + m.digest);' "$1" "$BASE_LIST" "$BASE_IMAGE"
  }
  IFS=, read -ra PLATFORM_LIST <<<"$PLATFORMS"
  for platform in "${PLATFORM_LIST[@]}"; do
    tag="localhost/$NAME:build-$$-${platform//\//-}"
    base=$(base_for "$platform")
    echo "    $platform from $base"
    podman build --pull=always --format docker --platform "$platform" --build-arg "RUNTIME_IMAGE=$base" \
      "${LABELS[@]}" -t "$tag" .
    BUILT+=("$tag")
    actual=$(podman image inspect "$tag" --format '{{.Os}}/{{.Architecture}}')
    expected=$(cut -d/ -f1,2 <<<"$platform") # os/arch; the variant is not compared
    if [ "$actual" != "$expected" ]; then
      echo "Built $actual instead of $platform; not releasing." >&2
      exit 1
    fi
    podman manifest add "$LIST" "containers-storage:$tag" >/dev/null
  done
  podman manifest inspect "$LIST" | node -e "
    const m = JSON.parse(require('fs').readFileSync(0, 'utf8')).manifests;
    const got = m.map((x) => x.platform.os + '/' + x.platform.architecture).sort().join(',');
    const want = process.argv[1].split(',').map((p) => p.split('/').slice(0, 2).join('/')).sort().join(',');
    console.log('    manifest list:', got);
    if (got !== want) { console.error('manifest list is ' + got + ', expected ' + want); process.exit(1); }" "$PLATFORMS"
  # Smoke-test the variant for this machine.
  native="linux/$(podman info --format '{{.Host.Arch}}')"
  podman build --format docker --platform "$native" --build-arg "RUNTIME_IMAGE=$(base_for "$native")" \
    "${LABELS[@]}" -t "$LOCAL" . >/dev/null
else
  docker buildx build --platform "$PLATFORMS" "${LABELS[@]}" . # fails early if a platform does not build
  docker buildx build --load "${LABELS[@]}" -t "$LOCAL" .
fi

echo "==> Smoke test on port $PORT"
"$ENGINE" run -d --name "$CONTAINER" -p "127.0.0.1:$PORT:3000" "$LOCAL" >/dev/null
for _ in $(seq 60); do
  curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null && break
  sleep 0.5
done
curl -fsS "http://127.0.0.1:$PORT/api/health" | grep -q '"status":"ok"'
curl -fsS "http://127.0.0.1:$PORT/api/maps" | grep -q '"name"'
curl -fsS "http://127.0.0.1:$PORT/api/metrics" | grep -q '^icinga_monitoring_map_icinga_up 1'
curl -fsS "http://127.0.0.1:$PORT/" | grep -q '<div id="root">'
echo "    health, maps, metrics and UI OK"

echo "==> Pushing $IMAGE:$VERSION and :latest"
if [ "$ENGINE" = podman ]; then
  for tag in "$VERSION" latest; do
    podman manifest push --all --format v2s2 --tls-verify="$TLS_VERIFY" "$LIST" "docker://$IMAGE:$tag"
  done
else
  docker buildx build --platform "$PLATFORMS" "${LABELS[@]}" -t "$IMAGE:$VERSION" -t "$IMAGE:latest" --push .
fi
echo "==> Done"
