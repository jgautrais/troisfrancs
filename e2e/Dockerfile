# Browser service of the end-to-end run: the tests and their dependencies are baked in,
# so no host path has to be mounted (the Docker host may not see the checkout).
FROM mcr.microsoft.com/playwright:v1.65.1-noble
WORKDIR /e2e
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY playwright.config.ts *.e2e.ts ./
CMD ["npx", "playwright", "test"]
