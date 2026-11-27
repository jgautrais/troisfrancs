import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";

const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");
writeFileSync(join(webRoot, "robots.txt"), "User-agent: *");

test("health reports status and the build version", async () => {
  const app = createApp({ version: "1.2.3", webRoot });
  const res = await app.request("/api/health");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "ok", version: "1.2.3" });
});

test("unknown api route returns a JSON 404", async () => {
  const app = createApp({ version: "dev", webRoot });
  const res = await app.request("/api/nope");
  expect(res.status).toBe(404);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(await res.json()).toEqual({ error: "not_found" });
});

test("unknown front route falls back to index.html", async () => {
  const app = createApp({ version: "dev", webRoot });
  const res = await app.request("/budgets/42");
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("<title>shell</title>");
});

test("static files are served as they are", async () => {
  const app = createApp({ version: "dev", webRoot });
  const res = await app.request("/robots.txt");
  expect(await res.text()).toBe("User-agent: *");
});
