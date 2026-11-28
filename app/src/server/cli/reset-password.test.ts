import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { account, session, user } from "../db/schema";
import { createTestDatabase } from "../test-db";
import { runResetPassword } from "./reset-password";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html>");
const cleanups: (() => Promise<void>)[] = [];
// Many throwaway databases to drop: in parallel, with room beyond the default 5 s hook timeout.
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

async function withAccount() {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  await runMigrations(database);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  const app = createApp({
    version: "test", webRoot, database, baseUrl: BASE_URL,
    secret: "test-secret-test-secret-test-secret-0123", setupToken: "TOKEN1234567",
  });
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify(body),
    }, { requestIP: () => ({ address: "127.0.0.1" }) });
  await post("/api/setup", { token: "TOKEN1234567", name: "Ada", email: "ada@example.com", password: "old password 123" });
  expect((await post("/api/auth/sign-in/email", { email: "ada@example.com", password: "old password 123" })).status).toBe(200);
  return { database, post };
}

test("resets the password, signs the user out everywhere, and accepts the new password", async () => {
  const { database, post } = await withAccount();
  const result = await runResetPassword(database, "Ada@Example.com", "brand new password");
  expect(result).toEqual({ ok: true, password: "brand new password" });
  expect(await database.db.select().from(session)).toHaveLength(0);
  expect((await post("/api/auth/sign-in/email", { email: "ada@example.com", password: "old password 123" })).status).toBe(401);
  expect((await post("/api/auth/sign-in/email", { email: "ada@example.com", password: "brand new password" })).status).toBe(200);
});

test("generates a valid password when none is given", async () => {
  const { database, post } = await withAccount();
  const result = await runResetPassword(database, "ada@example.com");
  if (!result.ok) throw new Error("expected success");
  expect(result.password.length).toBeGreaterThanOrEqual(10);
  expect((await post("/api/auth/sign-in/email", { email: "ada@example.com", password: result.password })).status).toBe(200);
});

test("fails cleanly on an unknown email and on an invalid password", async () => {
  const { database } = await withAccount();
  expect(await runResetPassword(database, "nobody@example.com")).toEqual({ ok: false, error: "unknown_email" });
  expect(await runResetPassword(database, "ada@example.com", "short")).toEqual({ ok: false, error: "invalid_password" });
});

test("gives a password to an account that only signs in through a provider", async () => {
  const { database, post } = await withAccount();
  await database.db.insert(user).values({ id: "u-sso", name: "Grace", email: "grace@example.com" });
  await database.db.insert(account).values({ id: "a-sso", accountId: "idp-1", providerId: "oidc", userId: "u-sso" });
  const result = await runResetPassword(database, "grace@example.com", "brand new password");
  expect(result).toEqual({ ok: true, password: "brand new password" });
  expect((await post("/api/auth/sign-in/email", { email: "grace@example.com", password: "brand new password" })).status).toBe(200);
});
