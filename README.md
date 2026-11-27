# Trois Francs

Trois Francs is a personal budgeting app. It is in preparation: for now the repository only
holds a minimal static page and the release pipeline.

## Run locally

```
docker compose up -d
```

Then open http://troisfrancs.localhost. Stop it with `docker compose down`.

## Build the image

```
docker build -t troisfrancs app
docker run --rm -p 8080:80 troisfrancs
```

The version shown in the page footer and in `/version.txt` is set with
`--build-arg VERSION=X.Y.Z` (default: `dev`).
