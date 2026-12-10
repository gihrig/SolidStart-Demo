# The front-end image (#342). Build from the repo root:
#   docker build -t solidstart-demo .
# The build context is the root because the front-end build reads the ts-rs
# bindings in backend/ (the `~backend-bindings` alias, ADR-0010). Each stage
# copies only the files it needs; `.dockerignore` keeps the rest out of the
# context. The back-end binary and the entrypoint stay in #19.

FROM oven/bun:1.4.5 AS bun

# Build: bun installs the packages; the Vite+ launcher (vp) runs on Node.
FROM node:26.14.0-slim AS base
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app/frontend
COPY frontend/package.json frontend/bun.lock frontend/bunfig.toml ./
# `--ignore-scripts` skips the `prepare` script (`vp config`, the local git
# hooks): it needs `git`, and the image has no repository.
RUN bun install --frozen-lockfile --ignore-scripts

# The build inputs: the front-end source and config, and the bindings at the
# same relative path as in the repo (`../backend/...`).
COPY frontend/vite.config.ts frontend/tsconfig.json frontend/postcss.config.mjs ./
COPY frontend/public ./public
COPY frontend/src ./src
COPY backend/crates/services/web-server/bindings /app/backend/crates/services/web-server/bindings
RUN node_modules/.bin/vp build

# Runtime packages: the server bundle imports solid-js, @solidjs/web and
# neosanitize, so the image needs the production dependencies, and no dev
# dependency. `--omit peer` keeps out the router's optional build-time peer,
# filesystem-routing, which the bundle does not import.
FROM base AS prod-deps
RUN rm -rf node_modules && bun install --frozen-lockfile --production --ignore-scripts --omit peer

# Production: the Node server that `start.nodeServer` writes.
FROM node:26.14.0-slim
WORKDIR /app
COPY frontend/package.json ./
COPY --from=prod-deps /app/frontend/node_modules ./node_modules
COPY --from=base /app/frontend/dist ./dist

EXPOSE 3000
CMD ["node", "dist/server/node.js"]
