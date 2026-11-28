import { resolve } from "node:path";
import { count } from "drizzle-orm";
import { accessWarnings, parseAccessSettings } from "./access";
import { oidcWarnings, parseOidcSettings } from "./oidc";
import { createApp } from "./app";
import { parseTrustedProxies } from "./client-ip";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { user } from "./db/schema";
import { generateSetupToken } from "./setup-token";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");

const isProduction = process.env.NODE_ENV === "production";
const secret = process.env.BETTER_AUTH_SECRET || (isProduction ? "" : "development-only-secret-change-me-0123456789");
if (secret.length < 32) throw new Error("BETTER_AUTH_SECRET must be set to a random string of at least 32 characters");

const port = Number(process.env.PORT) || 3000;
const baseUrl = (process.env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, "");

const database = createDb(databaseUrl);
// Migrate before listening: the app never serves requests on an outdated schema.
await runMigrations(database);

// A new token at every start; it only works while the instance has no account.
const setupToken = generateSetupToken();
const [{ n }] = await database.db.select({ n: count() }).from(user);
if (n === 0) console.log(`Open ${baseUrl}/setup and enter: ${setupToken}`);

const access = parseAccessSettings(process.env);
const oidc = parseOidcSettings(process.env);
for (const w of [...oidcWarnings(process.env), ...accessWarnings(access, { otherSignIn: oidc !== null })]) console.warn(`WARNING: ${w}`);

const app = createApp({
  version: process.env.VERSION || "dev",
  webRoot: resolve(process.env.WEB_ROOT || "dist/web"),
  database,
  baseUrl,
  secret,
  setupToken,
  access,
  oidc,
  trustedProxies: parseTrustedProxies(process.env.TRUSTED_PROXIES),
});

export default {
  port,
  // The second argument is the Bun server: it tells the app which address the connection comes from.
  fetch: (req: Request, server: Parameters<typeof app.fetch>[1]) => app.fetch(req, server),
};
