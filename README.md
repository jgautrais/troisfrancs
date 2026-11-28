# Trois Francs

Trois Francs is a personal budgeting app. It is in preparation: for now the repository holds
the application skeleton (Bun, Hono and a Svelte single-page app) and the release pipeline.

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

```
docker build -t troisfrancs app
docker run --rm -p 8080:3000 troisfrancs
```

The version reported by `/api/health` and shown in the page is set with
`--build-arg VERSION=X.Y.Z` (default: `dev`).

## Operations

### Reset a forgotten password

There is no email: an operator resets a password from the server. The command sets a new
password, closes every session of that account, and prints the new password (generated when
you do not give one). It fails with an error message when no account has that email.

```
docker compose exec troisfrancs bun run user:reset-password <email>
```

Use `--password-stdin` to choose the password yourself (10 to 128 characters):
`echo 'a long new password' | docker compose exec -T troisfrancs bun run user:reset-password <email> --password-stdin`.
The service is called `troisfrancs` in the provided compose files.
