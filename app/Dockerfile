FROM nginx:alpine

# Release number without the leading "v"; "dev" for any build that is not a release.
ARG VERSION=dev
LABEL org.opencontainers.image.version=$VERSION

COPY index.html /usr/share/nginx/html/index.html

RUN set -eu; \
    label="v$VERSION"; \
    [ "$VERSION" != dev ] || label=dev; \
    sed -i "s|@VERSION@|$label|" /usr/share/nginx/html/index.html; \
    echo "$VERSION" > /usr/share/nginx/html/version.txt
