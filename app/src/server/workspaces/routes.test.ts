import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { user, workspace, workspaceMember } from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { SWATCHES } from "../swatches";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";
import { pickDefaultSwatch, WORKSPACES_MAX } from "./service";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

async function fresh(wrap: (database: ReturnType<typeof createDb>) => ReturnType<typeof createDb> = (d) => d) {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  await runMigrations(database);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  const setupToken = generateSetupToken();
  const app = createApp({
    version: "test",
    webRoot,
    database: wrap(database),
    baseUrl: BASE_URL,
    secret: "test-secret-test-secret-test-secret-0123",
    setupToken,
    access: { allowSignup: true },
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const f = await createIsolationFixture({ request, database, baseUrl: BASE_URL, setupToken });
  const api = async (who: IsolationUser | undefined, method: string, path: string, body?: unknown) => {
    const res = await f.as(who, path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const names = async (who: IsolationUser) =>
    (await api(who, "GET", "/api/workspaces")).body.workspaces.map((w: { name: string }) => w.name);
  return { f, api, names, database };
}

test("the isolation helper: B and the administrator get 404 on A's workspace, no session gets 401", async () => {
  const { f } = await fresh();
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}`);
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/last-used`, { method: "POST" });
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Hacked" }),
  });
});

test("the isolation also covers paths below the workspace that no route serves", async () => {
  const { f } = await fresh();
  const intruder = await f.as(f.b, `/api/workspaces/${f.a.workspaceId}/accounts`);
  const missing = await f.as(f.b, `/api/workspaces/nope/accounts`);
  expect(intruder.status).toBe(404);
  expect(await intruder.text()).toBe(await missing.text());
});

test("without a session every workspace route answers 401", async () => {
  const { api } = await fresh();
  expect((await api(undefined, "GET", "/api/workspaces")).status).toBe(401);
  expect((await api(undefined, "POST", "/api/workspaces", { name: "X" })).status).toBe(401);
});

test("a rename or a colour change on another user's workspace is a 404 and changes nothing", async () => {
  const { f, api, database } = await fresh();
  const rename = await api(f.b, "PATCH", `/api/workspaces/${f.a.workspaceId}`, { name: "Hacked", color: "slate" });
  expect(rename.status).toBe(404);
  const del = await api(f.b, "DELETE", `/api/workspaces/${f.a.workspaceId}`, { name: "Personnel" });
  expect(del.status).toBe(404);
  const [row] = await database.db.select().from(workspace).where(eq(workspace.id, f.a.workspaceId));
  expect(row).toMatchObject({ name: "Personnel", color: "blue" });
});

test("the list is sorted without regard to case and carries the colour", async () => {
  const { f, api } = await fresh();
  for (const name of ["zèbre", "Alpha", "beta"]) expect((await api(f.a, "POST", "/api/workspaces", { name })).status).toBe(201);
  const list = await api(f.a, "GET", "/api/workspaces");
  expect(list.body.workspaces.map((w: { name: string }) => w.name)).toEqual(["Alpha", "beta", "Personnel", "zèbre"]);
  expect(list.body.workspaces.every((w: { color: string }) => SWATCHES.includes(w.color as never))).toBe(true);
  // B sees only their own.
  expect((await api(f.b, "GET", "/api/workspaces")).body.workspaces).toHaveLength(1);
});

test("names: trimmed, 1 to 40 characters, unique per user without regard to case", async () => {
  const { f, api, names } = await fresh();
  for (const name of ["  ", "", "a".repeat(41), 12, null]) {
    const res = await api(f.a, "POST", "/api/workspaces", { name });
    expect(res).toMatchObject({ status: 400, body: { error: "invalid_name" } });
  }
  expect((await api(f.a, "POST", "/api/workspaces", { name: "a".repeat(40) })).status).toBe(201);
  const created = await api(f.a, "POST", "/api/workspaces", { name: " Perso " });
  expect(created).toMatchObject({ status: 201, body: { name: "Perso" } });
  for (const name of ["perso", "PERSO"]) {
    expect(await api(f.a, "POST", "/api/workspaces", { name })).toMatchObject({ status: 409, body: { error: "name_taken" } });
  }
  // Another user may use the same name.
  expect((await api(f.b, "POST", "/api/workspaces", { name: "Perso" })).status).toBe(201);
  expect(await names(f.a)).toContain("Perso");
});

test("a rename keeps the uniqueness rule, but a workspace may change the case of its own name", async () => {
  const { f, api } = await fresh();
  const { body } = await api(f.a, "POST", "/api/workspaces", { name: "Asso" });
  expect(await api(f.a, "PATCH", `/api/workspaces/${body.id}`, { name: "personnel" })).toMatchObject({ status: 409, body: { error: "name_taken" } });
  expect(await api(f.a, "PATCH", `/api/workspaces/${body.id}`, { name: "  ASSO " })).toMatchObject({ status: 200, body: { name: "ASSO" } });
  expect((await api(f.a, "PATCH", `/api/workspaces/${body.id}`, { name: " " })).body.error).toBe("invalid_name");
  expect((await api(f.a, "PATCH", `/api/workspaces/${body.id}`, {})).body.error).toBe("nothing_to_change");
});

test("colours: an unknown key is refused, a change is stored as a swatch key", async () => {
  const { f, api } = await fresh();
  for (const color of ["not-a-swatch", "red", "", 3, null]) {
    expect(await api(f.a, "POST", "/api/workspaces", { name: "X", color })).toMatchObject({ status: 400, body: { error: "invalid_color" } });
    expect(await api(f.a, "PATCH", `/api/workspaces/${f.a.workspaceId}`, { color })).toMatchObject({ status: 400, body: { error: "invalid_color" } });
  }
  expect(await api(f.a, "PATCH", `/api/workspaces/${f.a.workspaceId}`, { color: "plum" })).toMatchObject({ status: 200, body: { color: "plum" } });
  expect((await api(f.a, "POST", "/api/workspaces", { name: "Y", color: "slate" })).body.color).toBe("slate");
});

test("the default colour is the first swatch the user does not use, else the first", async () => {
  expect(pickDefaultSwatch(["blue", "teal"])).toBe("ochre");
  expect(pickDefaultSwatch([...SWATCHES])).toBe("blue");
  expect(pickDefaultSwatch(["teal"])).toBe("blue");
  const { f, api } = await fresh();
  // The Default workspace is blue.
  expect((await api(f.a, "POST", "/api/workspaces", { name: "T", color: "teal" })).status).toBe(201);
  expect((await api(f.a, "POST", "/api/workspaces", { name: "O" })).body.color).toBe("ochre");
  for (let i = 0; i < 5; i++) await api(f.a, "POST", "/api/workspaces", { name: `W${i}` });
  expect((await api(f.a, "GET", "/api/workspaces")).body.workspaces.map((w: { color: string }) => w.color).sort()).toEqual([...SWATCHES].sort());
  expect((await api(f.a, "POST", "/api/workspaces", { name: "All used" })).body.color).toBe("blue");
});

test("the 21st workspace is refused", async () => {
  const { f, api, names } = await fresh();
  for (let i = 1; i < WORKSPACES_MAX; i++) expect((await api(f.a, "POST", "/api/workspaces", { name: `W${i}` })).status).toBe(201);
  expect(await api(f.a, "POST", "/api/workspaces", { name: "One too many" })).toMatchObject({ status: 409, body: { error: "limit_reached" } });
  expect(await names(f.a)).toHaveLength(20);
});

test("concurrent creations cannot exceed the limit or duplicate a name", async () => {
  const { f, api, names } = await fresh();
  const same = await Promise.all([1, 2, 3, 4].map(() => api(f.a, "POST", "/api/workspaces", { name: "Same" })));
  expect(same.filter((r) => r.status === 201)).toHaveLength(1);
  expect((await names(f.a)).filter((n: string) => n === "Same")).toHaveLength(1);
});

test("deleting: the name must match exactly, the last workspace stays, the others are untouched", async () => {
  const { f, api, names, database } = await fresh();
  expect(await api(f.a, "DELETE", `/api/workspaces/${f.a.workspaceId}`, { name: "Personnel" })).toMatchObject({ status: 409, body: { error: "last_workspace" } });
  const { body } = await api(f.a, "POST", "/api/workspaces", { name: "Asso" });
  for (const typed of [undefined, "", "Perso", "asso", "Asso!", 5]) {
    expect(await api(f.a, "DELETE", `/api/workspaces/${body.id}`, typed === undefined ? {} : { name: typed })).toMatchObject({ status: 400, body: { error: "name_mismatch" } });
  }
  expect(await names(f.a)).toEqual(["Asso", "Personnel"]);
  expect((await api(f.a, "DELETE", `/api/workspaces/${body.id}`, { name: " Asso " })).status).toBe(200);
  expect(await names(f.a)).toEqual(["Personnel"]);
  expect(await database.db.select().from(workspace).where(eq(workspace.id, body.id))).toHaveLength(0);
  expect(await database.db.select().from(workspaceMember).where(eq(workspaceMember.workspaceId, body.id))).toHaveLength(0);
  expect((await api(f.a, "GET", `/api/workspaces/${body.id}`)).status).toBe(404);
});

test("the last used workspace is stored, and forgotten when that workspace is deleted", async () => {
  const { f, api, database } = await fresh();
  const { body } = await api(f.a, "POST", "/api/workspaces", { name: "Asso" });
  expect((await api(f.a, "POST", `/api/workspaces/${body.id}/last-used`)).status).toBe(200);
  expect((await api(f.a, "GET", "/api/workspaces")).body.lastWorkspaceId).toBe(body.id);
  // Another user's workspace cannot become one's last used.
  expect((await api(f.b, "POST", `/api/workspaces/${body.id}/last-used`)).status).toBe(404);
  const [b] = await database.db.select({ last: user.lastWorkspaceId }).from(user).where(eq(user.id, f.b.userId));
  expect(b.last).toBeNull();
  await api(f.a, "DELETE", `/api/workspaces/${body.id}`, { name: "Asso" });
  expect((await api(f.a, "GET", "/api/workspaces")).body.lastWorkspaceId).toBeNull();
});

test("the membership check runs once per request, on the workspace itself and below it", async () => {
  let checks = 0;
  // Counts the reads of workspace_member (only the workspace middleware makes any on these routes).
  const counting = (database: ReturnType<typeof createDb>) => ({
    ...database,
    db: new Proxy(database.db, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver);
        if (key !== "select") return value;
        return (...args: unknown[]) => {
          const builder = (value as (...a: unknown[]) => any).apply(target, args);
          const from = builder.from.bind(builder);
          builder.from = (table: unknown) => {
            if (table === workspaceMember) checks++;
            return from(table);
          };
          return builder;
        };
      },
    }),
  });
  const { f } = await fresh(counting);
  for (const path of [`/api/workspaces/${f.a.workspaceId}`, `/api/workspaces/${f.a.workspaceId}/nothing`]) {
    checks = 0;
    await f.as(f.a, path, {});
    expect(checks).toBe(1);
  }
});

test("a request that changes data must come from the app and carry JSON", async () => {
  const { f, api } = await fresh();
  const raw = (headers: Record<string, string>, method = "POST", path = "/api/workspaces", body = JSON.stringify({ name: "Forged" })) =>
    f.app.request(path, { method, headers: { cookie: f.a.cookie, ...headers }, body });
  // A form on another site: text/plain is a "simple" request that a browser sends with the cookie.
  const forged: Record<string, string>[] = [
    { origin: "https://evil.example", "content-type": "application/json" },
    { origin: "https://evil.example", "content-type": "text/plain" },
    { "content-type": "application/json" },
  ];
  for (const headers of forged) expect((await raw(headers)).status).toBe(403);
  expect((await raw({ origin: BASE_URL, "content-type": "text/plain" })).status).toBe(415);
  expect((await raw({ origin: BASE_URL, "content-type": "text/plain" }, "PATCH", `/api/workspaces/${f.a.workspaceId}`)).status).toBe(415);
  expect((await raw({ origin: "https://evil.example" }, "POST", `/api/workspaces/${f.a.workspaceId}/last-used`, undefined)).status).toBe(403);
  expect((await raw({ origin: "https://evil.example" }, "DELETE", `/api/workspaces/${f.a.workspaceId}`)).status).toBe(403);
  expect((await api(f.a, "GET", "/api/workspaces")).body.workspaces.map((w: { name: string }) => w.name)).toEqual(["Personnel"]);
  // The app itself (same origin, JSON, or no body) still works.
  expect((await raw({ origin: BASE_URL, "content-type": "application/json; charset=utf-8" })).status).toBe(201);
  expect((await raw({ origin: BASE_URL }, "POST", `/api/workspaces/${f.a.workspaceId}/last-used`, undefined)).status).toBe(200);
  // Reading needs neither.
  expect((await raw({}, "GET", "/api/workspaces", undefined)).status).toBe(200);
});
