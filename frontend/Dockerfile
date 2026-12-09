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

# Production: Nitro's Node preset writes a standalone server, so the image
# needs only .output and no node_modules.
FROM node:26.14.0-slim
WORKDIR /app
COPY --from=base /app/.output ./.output

EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
