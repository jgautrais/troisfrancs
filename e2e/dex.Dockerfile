# Identity provider of the end-to-end run, with its config baked in (no bind mount).
FROM dexidp/dex:v2.41.1
COPY dex.yml /etc/dex/config.yml
