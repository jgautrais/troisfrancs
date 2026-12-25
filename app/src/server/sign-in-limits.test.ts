import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { createApp } from "./app";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { createRateLimitStore } from "./rate-limit-store";
import { generateSetupToken } from "./setup-token";
import { createTestDatabase } from "./test-db";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

const admin = { name: "Ada", email: "ada@example.com", password: "correct horse battery" };
const tooMany = { message: "Too many requests. Please try again later." };
const WRONG_CREDENTIALS = [401, "INVALID_EMAIL_OR_PASSWORD"];

/** A refusal with its cause: a status alone would pass for any failure. */
const cause = async (res: Response) => [res.status, ((await res.json()) as { code?: string }).code];
const limited = async (res: Response) => expect([res.status, await res.json()]).toEqual([429, tooMany]);

/** An app behind a trusted proxy, with its administrator; each sign-in comes from a new client address unless told. */
async function fresh() {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  await runMigrations(database);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  const setupToken = generateSetupToken();
  const app = createApp({ version: "test", webRoot, database, baseUrl: BASE_URL, secret: "test-secret-test-secret-test-secret-0123", setupToken, trustedProxies: ["10.0.0.0/8"] });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(
      path,
      { method: "POST", headers: { "content-type": "application/json", origin: BASE_URL, ...headers }, body: JSON.stringify(body) },
      { requestIP: () => ({ address: "10.1.2.3" }) },
    );
  let clients = 0;
  const signIn = (email: string, password = "not the password", ip = `198.51.${Math.floor(++clients / 250)}.${(clients % 250) + 1}`) =>
    post("/api/auth/sign-in/email", { email, password }, { "x-forwarded-for": ip });
  const fail = async (times: number, email = admin.email) => {
    for (let i = 0; i < times; i++) expect(await cause(await signIn(email))).toEqual(WRONG_CREDENTIALS);
  };
  /** Makes every counter as old as if `ms` had gone by. */
  const wait = async (ms: number) => {
    await database.db.execute(sql`update rate_limit set last_request = last_request - ${ms}`);
  };
  expect((await post("/api/setup", { ...admin, token: setupToken })).status).toBe(200);
  /** Dates the counter of the address from now: a slow password check must not eat up the delay under test. */
  const justNow = async () => {
    await database.db.execute(sql`update rate_limit set last_request = ${Date.now()} where key like 'sign-in-address|%'`);
  };
  const failures = async () =>
    (await database.db.execute(sql`select count from rate_limit where key like 'sign-in-address|%'`)) as unknown as { count: number }[];
  return { database, post, signIn, fail, wait, justNow, failures };
}

test("after eleven failures on an address, the next attempt must wait, even from a new client with the right password", async () => {
  const f = await fresh();
  await f.fail(11);
  await f.justNow();
  const early = await f.signIn(admin.email, admin.password);
  await limited(early.clone());
  expect(early.headers.get("x-retry-after")).toBe("1");
  expect(early.headers.getSetCookie()).toEqual([]);
  await f.wait(1000);
  expect((await f.signIn(admin.email, admin.password)).status).toBe(200);
});

const answer = async (res: Response) => [res.status, res.headers.get("x-retry-after"), await res.json()];

test("an address nobody has is slowed down exactly like an existing one", async () => {
  const f = await fresh();
  const seen: unknown[][] = [];
  for (const email of [admin.email, "nobody@example.com"]) {
    const answers: unknown[] = [];
    for (let i = 0; i < 11; i++) answers.push(await answer(await f.signIn(email)));
    await f.justNow();
    answers.push(await answer(await f.signIn(email)));
    seen.push(answers);
  }
  expect(seen[1]).toEqual(seen[0]);
  expect(seen[0].at(-1)).toEqual([429, "1", tooMany]);
});

test("an address counts however it is typed, and only its hash is kept", async () => {
  const f = await fresh();
  await f.fail(6, "Ada@Example.COM");
  await f.fail(5, admin.email);
  await f.justNow();
  await limited(await f.signIn("ADA@example.com"));
  const keys = (await f.database.db.execute(sql`select key from rate_limit`)) as unknown as { key: string }[];
  expect(keys.map((k) => k.key).join()).not.toMatch(/example/i);
  // Another address is not slowed down.
  expect(await cause(await f.signIn("eve@example.com"))).toEqual(WRONG_CREDENTIALS);
});

test("a successful sign-in forgets the failures of its address", async () => {
  const f = await fresh();
  await f.fail(10);
  expect((await f.signIn(admin.email, admin.password)).status).toBe(200);
  await f.fail(11);
  await f.justNow();
  await limited(await f.signIn(admin.email));
});

test("an hour without a new failure forgets an address, a shorter time does not", async () => {
  const f = await fresh();
  await f.fail(11);
  await f.wait(59 * 60_000);
  // Still remembered: these are the twelfth to the fourteenth.
  await f.fail(3);
  await f.justNow();
  await limited(await f.signIn(admin.email));
  await f.wait(60 * 60_000);
  await f.fail(11);
  await f.justNow();
  await limited(await f.signIn(admin.email));
});

test("simultaneous attempts cannot all pass: three only after a wait", async () => {
  const f = await fresh();
  await f.fail(11);
  await f.wait(1000);
  const answers = await Promise.all(Array.from({ length: 8 }, async () => String(await cause(await f.signIn(admin.email)))));
  expect(answers.sort()).toEqual([...Array<string>(3).fill(String(WRONG_CREDENTIALS)), ...Array<string>(5).fill("429,")]);
});

test("the limit per client address comes first: what it refuses does not count for the e-mail address", async () => {
  const f = await fresh();
  const one = "198.51.100.200";
  for (let i = 0; i < 5; i++) expect(await cause(await f.signIn(admin.email, "not the password", one))).toEqual(WRONG_CREDENTIALS);
  for (let i = 0; i < 10; i++) await limited(await f.signIn(admin.email, "not the password", one));
  expect((await f.failures())[0].count).toBe(5);
});

test("an attempt refused for its e-mail address has counted for its client address", async () => {
  const f = await fresh();
  await f.fail(11);
  await f.database.db.execute(sql`update rate_limit set last_request = ${Date.now() + 60_000} where key like 'sign-in-address|%'`);
  const one = "198.51.100.201";
  for (let i = 0; i < 5; i++) await limited(await f.signIn(admin.email, "not the password", one));
  // The sixth request of this client is refused even on another e-mail address.
  await limited(await f.signIn("eve@example.com", "not the password", one));
});

test("each wait lets three attempts through and doubles up to a minute; an early attempt neither counts nor postpones", async () => {
  const f = await fresh();
  const store = createRateLimitStore(f.database, 600);
  const attempt = () => store.consumeSignInAddress("slow@example.com");
  for (let i = 0; i < 11; i++) expect((await attempt()).allowed).toBe(true);
  for (const seconds of [1, 2, 4, 8, 16, 32, 60, 60]) {
    expect(await attempt()).toEqual({ allowed: false, retryAfter: seconds });
    await f.wait((seconds - 1) * 1000);
    // Refused again, with only the rest of the same delay to wait.
    expect(await attempt()).toEqual({ allowed: false, retryAfter: 1 });
    await f.wait(1000);
    for (let i = 0; i < 3; i++) expect((await attempt()).allowed).toBe(true);
  }
  expect((await f.failures())[0].count).toBe(35);
});

test("one client address is enough to take every attempt: three a minute, never blocked by its own limit", async () => {
  const f = await fresh();
  const one = "198.51.100.202";
  const tries = async (times: number) => {
    await f.wait(60_000);
    for (let i = 0; i < times; i++) expect(await cause(await f.signIn(admin.email, "not the password", one))).toEqual(WRONG_CREDENTIALS);
  };
  // The free failures, as many as its own limit lets through each time.
  for (const times of [5, 5, 1]) await tries(times);
  for (let minute = 0; minute < 8; minute++) await tries(3);
  // The owner, from anywhere else and with the right password, has a minute to wait.
  await f.justNow();
  const owner = await f.signIn(admin.email, admin.password);
  expect([owner.status, owner.headers.get("x-retry-after")]).toEqual([429, "60"]);
});

test("the cleanup started by another counter spares an address for an hour", async () => {
  const f = await fresh();
  const store = createRateLimitStore(f.database, 600);
  await store.consumeSignInAddress("kept@example.com");
  const cleanup = () => store.consume("203.0.113.50|/sign-in/social", { window: 10, max: 3 });
  await f.wait(11 * 60_000);
  await cleanup();
  expect(await f.failures()).toHaveLength(1);
  await f.wait(50 * 60_000);
  await cleanup();
  expect(await f.failures()).toHaveLength(0);
});
