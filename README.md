# Trois Francs

Trois Francs is a self-hosted budgeting app. People sign in with a password or an OpenID Connect provider, and organise their money in workspaces: accounts, transactions, transfers, categories, payees, recurring transactions and budgets, with a summary of where the money goes. It ships as a single container image and stores its data in PostgreSQL.

Documentation (installation, configuration, operations such as resetting a forgotten password): https://troisfrancs-docs.jeremygautrais.fr

Try it without installing anything (one shared account, data reset regularly): https://troisfrancs-demo.jeremygautrais.fr

Released under the [MIT license](LICENSE). To report a security issue, see [SECURITY.md](SECURITY.md).

## Quick start

This runs the latest release for this machine only. It needs Docker with the Compose plugin, on `linux/amd64` or `linux/arm64`.

```
mkdir troisfrancs && cd troisfrancs
curl -LO https://github.com/jgautrais/troisfrancs/releases/latest/download/compose.yml
curl -Lo .env https://github.com/jgautrais/troisfrancs/releases/latest/download/env.example
cat >> .env <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 32)
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
BASE_URL=http://localhost:3000
EOF
docker compose up -d
```

Read the setup code with `docker compose logs troisfrancs`, then open http://localhost:3000/setup. To run it on a server, follow the installation page of the documentation.

## Run locally

```
docker compose up -d
```

Then open http://troisfrancs.localhost. Stop it with `docker compose down`.

To configure an instance, copy the sample environment file with `cp .env.example .env` and fill in the values; `.env.example` describes every variable.

## Access settings

Two environment variables control who can use an instance (both optional):

| Variable | Default | Effect |
| --- | --- | --- |
| `ALLOW_SIGNUP` | `false` | `true` opens a sign-up page (display name, email, password) linked from the sign-in page. When `false`, the sign-up page and endpoint are refused by the server. |
| `PASSWORD_LOGIN` | `true` | `false` turns off email and password sign-in: the form is hidden and the server refuses the request. The server logs a warning at start if no other sign-in method is configured. |

The first account is always created from the setup page, whatever these settings say: until it exists, sign-up and single sign-on cannot create one.

With an OpenID Connect provider, a person who signs in with an address already used by a local account is attached to that account only while `ALLOW_SIGNUP` is `false`. When sign-up is open, anyone could have registered someone else's address beforehand, so the provider is never attached to an existing local account (a new account is not created either, as the address is taken).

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

The build needs BuildKit, the default builder of Docker (on some Linux distributions, install the Buildx plugin).

```
docker build -t troisfrancs app
docker run --rm -p 8080:3000 troisfrancs
```

The version reported by `/api/health` and shown in the page is set with
`--build-arg VERSION=X.Y.Z` (default: `dev`).
