import { resolve } from "node:path";
import { createApp } from "./app";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");

const database = createDb(databaseUrl);
// Migrate before listening: the app never serves requests on an outdated schema.
await runMigrations(database);

const app = createApp({
  version: process.env.VERSION || "dev",
  webRoot: resolve(process.env.WEB_ROOT || "dist/web"),
  database,
});

export default {
  port: Number(process.env.PORT) || 3000,
  fetch: app.fetch,
};
