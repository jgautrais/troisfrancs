import { Hono } from "hono";
import { serveStatic } from "hono/bun";

export interface AppOptions {
  version: string;
  /** Directory holding the built front end (Vite output). */
  webRoot: string;
}

export function createApp({ version, webRoot }: AppOptions) {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ status: "ok", version }));
  app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

  app.use("*", serveStatic({ root: webRoot }));
  // SPA fallback: any other route gets the front-end shell.
  app.get("*", serveStatic({ root: webRoot, path: "index.html" }));

  return app;
}
