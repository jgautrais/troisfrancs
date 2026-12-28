# Every stage that runs a command runs on the build platform (BuildKit), so that another architecture needs
# no emulation: the last stage only copies.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Tests: `docker build --target test` then run with DATABASE_URL set.
FROM --platform=$BUILDPLATFORM deps AS test
COPY . .
CMD ["bun", "test", "--timeout", "30000"]

# Type check: `docker build --target check` then run it (it generates the translations first).
FROM --platform=$BUILDPLATFORM deps AS check
COPY . .
CMD ["bun", "run", "check"]

FROM --platform=$BUILDPLATFORM deps AS build
COPY . .
RUN bun run build

# Everything the server runs, whatever the folder: all of src except the web sources (already built
# into dist/web) and the tests. A new folder of src is picked up without touching this file.
FROM --platform=$BUILDPLATFORM deps AS server-src
COPY src ./src
RUN rm -rf src/web && find src -name '*.test.ts' -delete

# Production dependencies, with the platform packages of the target architecture.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5-slim AS prod-deps
WORKDIR /app
ARG TARGETARCH
COPY package.json bun.lock ./
RUN case "$TARGETARCH" in amd64) cpu=x64 ;; arm64) cpu=arm64 ;; *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; esac \
  && bun install --frozen-lockfile --production --os=linux --cpu="$cpu"

FROM oven/bun:1.4.5-slim
WORKDIR /app

# Release number without the leading "v"; "dev" for any build that is not a release.
ARG VERSION=dev
LABEL org.opencontainers.image.version=$VERSION
ENV VERSION=$VERSION NODE_ENV=production PORT=3000 WEB_ROOT=/app/dist/web

COPY package.json bun.lock ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=server-src /app/src ./src
# The seed (src/server/db/fixtures.ts) imports one module of the web sources: the server-src stage leaves them out.
COPY --from=build /app/src/web/lib/unaccent.ts ./src/web/lib/unaccent.ts
COPY drizzle ./drizzle
COPY --from=build /app/dist/web ./dist/web

USER bun
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD bun -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["bun", "src/server/index.ts"]
