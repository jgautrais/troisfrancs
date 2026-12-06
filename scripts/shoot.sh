#!/bin/sh
# Screenshots of one page of the app, signed in with the sample account, in light and dark theme, on a
# phone and on a desktop screen (4 PNG files). Run it before handing in a change that touches the interface.
#   sh scripts/shoot.sh <path> <output-folder> [name]
#   sh scripts/shoot.sh / /tmp/shots home            -> /tmp/shots/home-{light,dark}-{mobile,desktop}.png
# A stack must be running, with the sample account (`bun run db:seed`):
# the preview (`docker compose -p troisfrancs -f compose.dev.yml up -d --build`) reached through the VM
# Traefik on 127.0.0.1:80. Environment: SHOOT_URL (the address the app believes it has, default
# https://troisfrancs.test.jeremygautrais.fr), SHOOT_EMAIL, SHOOT_PASSWORD (the sample account by default).
# Options (environment):
#   SHOOT_CLICK   CSS selectors separated by `|||`, clicked in order before every capture (open a filter, a menu...);
#                 one that is not visible at that screen size is skipped with a message.
#   SHOOT_FULLPAGE=0   capture the window only. The default full-page capture resizes the viewport, which can move
#                 the horizontal scroll of a container (a table on a phone): use 0 to see the page as a visitor does.
# The browser is the one of the end-to-end image (e2e/Dockerfile). No path of the checkout is mounted.
set -eu
[ "$#" -ge 2 ] || { echo "usage: shoot.sh <path> <output-folder> [name]" >&2; exit 2; }
root=$(cd "$(dirname "$0")/.." && pwd)
path=$1
out=$2
name=${3:-page}
url=${SHOOT_URL:-https://troisfrancs.test.jeremygautrais.fr}
mkdir -p "$out"

docker build -q -t tf-shoot "$root/e2e" >/dev/null
container=tf-shoot-$$
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT

# The script goes in through stdin. The page is loaded over plain HTTP on 127.0.0.1 with the Host of the
# preview. The session cookie is `__Secure-`, which a browser refuses to keep over HTTP: the script sends
# every request itself, with the cookie and X-Forwarded-Proto https, as a browser on the public address would.
docker run --rm -i --name "$container" --network host \
  -e SHOOT_CLICK="${SHOOT_CLICK:-}" -e SHOOT_FULLPAGE="${SHOOT_FULLPAGE:-1}" -e SHOOT_URL="$url" -e SHOOT_PATH="$path" -e SHOOT_NAME="$name" \
  -e SHOOT_EMAIL="${SHOOT_EMAIL:-sample@example.com}" -e SHOOT_PASSWORD="${SHOOT_PASSWORD:-sample-password}" \
  --entrypoint sh "$(docker image inspect -f '{{.Id}}' tf-shoot)" -c 'mkdir -p /shots && cd /e2e && node --input-type=module - && tar -C /shots -cf - .' > "$out/.shots.tar" <<'JS' || { rm -f "$out/.shots.tar"; exit 1; }
import http from "node:http";
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";

const base = new URL(process.env.SHOOT_URL);
const host = base.host;

const login = () => new Promise((resolve, reject) => {
  const body = JSON.stringify({ email: process.env.SHOOT_EMAIL, password: process.env.SHOOT_PASSWORD });
  const req = http.request({ host: "127.0.0.1", port: 80, path: "/api/auth/sign-in/email", method: "POST", headers: {
    Host: host, Origin: base.origin, "X-Forwarded-Proto": "https", "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body),
  } }, (res) => {
    res.resume();
    res.on("end", () => {
      const cookie = (res.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]).join("; ");
      if (res.statusCode !== 200 || !cookie) reject(new Error(`sign-in failed: HTTP ${res.statusCode} (is the sample account seeded?)`));
      else resolve(cookie);
    });
  });
  req.on("error", reject);
  req.end(body);
});

// The server redirects (`/` goes to the workspace): follow it here, a redirect inside the browser would skip the route below.
const finalPath = async (cookie, start) => {
  let path = start;
  for (let i = 0; i < 5; i++) {
    const location = await new Promise((resolve, reject) => {
      const req = http.get({ host: "127.0.0.1", port: 80, path, headers: { Host: host, Cookie: cookie, "X-Forwarded-Proto": "https" } }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode >= 300 && res.statusCode < 400 ? res.headers.location : null));
      });
      req.on("error", reject);
    });
    if (!location) return path;
    path = new URL(location, base).pathname;
  }
  return path;
};

const cookie = await login();
const target = await finalPath(cookie, process.env.SHOOT_PATH);
const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${base.hostname} 127.0.0.1`] });
const sizes = { mobile: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
for (const scheme of ["light", "dark"]) {
  for (const [size, viewport] of Object.entries(sizes)) {
    const context = await browser.newContext({ viewport, colorScheme: scheme, locale: "en", ignoreHTTPSErrors: true, deviceScaleFactor: 1 });
    // Same address on plain HTTP (127.0.0.1:80 through Traefik), with the headers the public address would carry.
    await context.route("**/*", async (route) => {
      const request = route.request();
      const headers = { ...request.headers(), host, cookie, "x-forwarded-proto": "https" };
      const to = request.url().replace(`http://${host}`, "http://127.0.0.1");
      await route.fulfill({ response: await route.fetch({ url: to, headers, maxRedirects: 0 }) });
    });
    const page = await context.newPage();
    await page.goto(`http://${host}${target}`, { waitUntil: "networkidle" });
    for (const selector of (process.env.SHOOT_CLICK ?? "").split(/\n|\|\|\|/).map((x) => x.trim()).filter(Boolean)) {
      const target = page.locator(selector).first();
      if (!(await target.isVisible())) { console.error(`SHOOT_CLICK: "${selector}" not visible at ${size} size, skipped`); continue; }
      await target.click();
      await page.waitForLoadState("networkidle");
    }
    await page.screenshot({ path: `/shots/${process.env.SHOOT_NAME}-${scheme}-${size}.png`, fullPage: process.env.SHOOT_FULLPAGE !== "0" });
    await context.close();
  }
}
await browser.close();
JS
tar -C "$out" -xf "$out/.shots.tar" && rm -f "$out/.shots.tar"
ls "$out"/"$name"-*.png
