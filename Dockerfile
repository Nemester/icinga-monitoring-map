# syntax=docker/dockerfile:1

# Base image of the runtime stage. release-image.sh passes the platform's own
# digest (node:24-alpine@sha256:…) when building with podman, which does not
# resolve the tag reliably per platform.
ARG RUNTIME_IMAGE=node:24-alpine

# ---- build stage -----------------------------------------------------------
# Runs on the build machine's own architecture: the output (JavaScript and
# pure-JS dependencies; SQLite is built into Node) is the same for every target
# platform, so multi-arch builds need no emulation.
# A different base image than the runtime stage: podman 4.x resolves an image
# name only once per build, so the same name here would give both stages the
# build machine's architecture.
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build && npm prune --omit=dev && mkdir -p /data

# ---- runtime stage ---------------------------------------------------------
FROM ${RUNTIME_IMAGE}
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/data/icinga-monitoring-map.sqlite
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/server/package.json ./apps/server/
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/server/demo ./apps/server/demo
COPY --from=build /app/apps/web/dist ./apps/web/dist
# No RUN in this stage, so building it for another platform needs no emulation.
COPY --from=build --chown=1000:1000 /data /data
USER node
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["node", "apps/server/dist/index.js"]
