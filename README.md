# Trois Francs

Trois Francs is a personal budgeting app. It is in preparation: for now the repository holds
the application skeleton (Bun, Hono and a Svelte single-page app) and the release pipeline.

## Run locally

```
docker compose up -d
```

Then open http://troisfrancs.localhost. Stop it with `docker compose down`.

## Develop

The app lives in `app/` (Bun is required, or use the `oven/bun` image).

```
cd app
bun install
bun test             # server tests
bun run build        # builds the front end into dist/web
bun run start        # serves the API and the build on http://localhost:3000
bun run dev          # Vite dev server with hot reload (proxies /api to port 3000)
```

## Build the image

```
docker build -t troisfrancs app
docker run --rm -p 8080:3000 troisfrancs
```

The version reported by `/api/health` and shown in the page is set with
`--build-arg VERSION=X.Y.Z` (default: `dev`).
