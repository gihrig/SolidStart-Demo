FROM oven/bun:1.4.5 AS bun

# Build: bun installs the packages; the Vite+ launcher (vp) runs on Node.
FROM node:26.14.0-slim AS base
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy source and build
COPY . .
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
COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=base /app/dist ./dist

EXPOSE 3000
CMD ["node", "dist/server/node.js"]
