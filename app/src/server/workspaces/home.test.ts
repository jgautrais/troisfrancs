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
import { createIsolationFixture } from "./isolation";
import { setLastWorkspace } from "./service";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

async function fresh() {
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
    database,
    baseUrl: BASE_URL,
    secret: "test-secret-test-secret-test-secret-0123",
    setupToken,
    access: { allowSignup: true },
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const f = await createIsolationFixture({ request, database, baseUrl: BASE_URL, setupToken });
  const location = async (who: typeof f.a | undefined, path: string) => {
    const res = await f.as(who, path);
    return res.status === 302 ? res.headers.get("location") : `status ${res.status}`;
  };
  return { f, database, location };
}

test("/ and /login lead to the alphabetically first workspace, then to the last used one", async () => {
  const { f, database, location } = await fresh();
  const [a1] = await database.db.select().from(workspace).where(eq(workspace.id, f.a.workspaceId));
  await database.db.update(workspace).set({ name: "Personnel" }).where(eq(workspace.id, a1.id));
  const association = "assocAAAAAAA";
  await database.db.insert(workspace).values({ id: association, name: "association", color: "ochre" });
  await database.db.insert(workspaceMember).values({ workspaceId: association, userId: f.a.userId, role: "owner" });

  expect(await location(f.a, "/")).toBe(`/w/${association}`);
  expect(await location(f.a, "/login")).toBe(`/w/${association}`);
  expect(await location(f.a, "/signup")).toBe(`/w/${association}`);

  const set = await f.as(f.a, `/api/workspaces/${f.a.workspaceId}/last-used`, { method: "POST" });
  expect(set.status).toBe(200);
  expect(await location(f.a, "/")).toBe(`/w/${f.a.workspaceId}`);
  // Another user is not affected.
  expect(await location(f.b, "/")).toBe(`/w/${f.b.workspaceId}`);
});

test("without a session, / and /w/<id> go to the sign-in page", async () => {
  const { f, location } = await fresh();
  expect(await location(undefined, "/")).toBe("/login");
  expect(await location(undefined, `/w/${f.a.workspaceId}`)).toBe(`/login?next=${encodeURIComponent(`/w/${f.a.workspaceId}`)}`);
  expect(await location(f.a, `/w/${f.a.workspaceId}`)).toBe("status 200");
});

test("a user without any workspace gets a Default workspace in their language when going to /", async () => {
  const { f, database, location } = await fresh();
  await database.db.update(user).set({ locale: "en" }).where(eq(user.id, f.b.userId));
  await database.db.delete(workspace).where(eq(workspace.id, f.b.workspaceId));
  const target = (await location(f.b, "/"))!;
  expect(target).toMatch(/^\/w\/[0-9A-Za-z]{12}$/);
  const rows = await database.db
    .select({ id: workspace.id, name: workspace.name })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.userId, f.b.userId));
  expect(rows).toEqual([{ id: target.slice(3), name: "Personal" }]);
  expect(await location(f.b, "/")).toBe(target);
});

test("another user's workspace or an unknown id is the same not-found answer through the API", async () => {
  const { f } = await fresh();
  const own = await f.as(f.a, `/api/workspaces/${f.a.workspaceId}`);
  expect(own.status).toBe(200);
  const other = await f.as(f.b, `/api/workspaces/${f.a.workspaceId}`);
  const unknown = await f.as(f.b, "/api/workspaces/nope");
  expect(other.status).toBe(404);
  expect(await other.text()).toBe(await unknown.text());
});

test("the last used workspace is only saved while the user still belongs to it", async () => {
  const { f, database } = await fresh();
  // The workspace is deleted between the membership check and the write: 404, not a 500.
  expect(await setLastWorkspace(database, f.a.userId, f.b.workspaceId)).toBe(false);
  expect(await setLastWorkspace(database, f.a.userId, "gone")).toBe(false);
  expect(await setLastWorkspace(database, f.a.userId, f.a.workspaceId)).toBe(true);
  const [row] = await database.db.select({ last: user.lastWorkspaceId }).from(user).where(eq(user.id, f.a.userId));
  expect(row.last).toBe(f.a.workspaceId);
});
