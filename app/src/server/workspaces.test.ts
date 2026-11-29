import { afterAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createAuth, createAccount } from "./auth";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { account, user, workspace, workspaceMember } from "./db/schema";
import { createTestDatabase } from "./test-db";
import { SWATCHES } from "./swatches";
import { resolveHomeWorkspace } from "./workspaces/service";
import { createDefaultWorkspace, defaultWorkspaceName, deleteUser } from "./workspaces";

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

async function freshDb() {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  return database;
}

const workspacesOf = (database: ReturnType<typeof createDb>, userId: string) =>
  database.db
    .select({ id: workspace.id, name: workspace.name, color: workspace.color, role: workspaceMember.role })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.userId, userId));

test("the swatches are the eight palette keys, in order", () => {
  expect([...SWATCHES]).toEqual(["blue", "teal", "ochre", "plum", "violet", "olive", "brick", "slate"]);
});

test("the Default workspace is named after the language, French when none", () => {
  expect(defaultWorkspaceName("fr")).toBe("Personnel");
  expect(defaultWorkspaceName(null)).toBe("Personnel");
  expect(defaultWorkspaceName(undefined)).toBe("Personnel");
  expect(defaultWorkspaceName("en")).toBe("Personal");
});

test("the migration gives existing users their Default workspace", async () => {
  const database = await freshDb();
  // Apply everything before the workspace migration, as an older version of the app would have.
  const folder = mkdtempSync(join(tmpdir(), "drizzle-"));
  cpSync(new URL("../../drizzle", import.meta.url).pathname, folder, { recursive: true });
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const full = { ...journal, entries: journal.entries.slice() };
  journal.entries = journal.entries.filter((e: { tag: string }) => e.tag < "0003");
  writeFileSync(journalPath, JSON.stringify(journal));
  await migrate(database.db, { migrationsFolder: folder });

  const insert = (id: string, locale: string | null) =>
    database.db.execute(
      `insert into "user" (id, name, email, locale) values ('${id}', '${id}', '${id}@example.com', ${locale ? `'${locale}'` : "null"})` as never,
    );
  await insert("u-fr", "fr");
  await insert("u-none", null);
  await insert("u-en", "en");

  writeFileSync(journalPath, JSON.stringify(full));
  await migrate(database.db, { migrationsFolder: folder });

  for (const [id, name] of [["u-fr", "Personnel"], ["u-none", "Personnel"], ["u-en", "Personal"]] as const) {
    const rows = await workspacesOf(database, id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name, color: "blue", role: "owner" });
    expect(rows[0].id).toMatch(/^[0-9A-Za-z]{12}$/);
  }
});

test("the ids the migration generates are uniform over the 62 characters", async () => {
  const database = await freshDb();
  const folder = mkdtempSync(join(tmpdir(), "drizzle-"));
  cpSync(new URL("../../drizzle", import.meta.url).pathname, folder, { recursive: true });
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const full = { ...journal, entries: journal.entries.slice() };
  journal.entries = journal.entries.filter((e: { tag: string }) => e.tag < "0003");
  writeFileSync(journalPath, JSON.stringify(journal));
  await migrate(database.db, { migrationsFolder: folder });
  await database.db.execute(`insert into "user" (id, name, email) select 'u' || n, 'u', 'u' || n || '@example.com' from generate_series(1, 1500) n` as never);
  writeFileSync(journalPath, JSON.stringify(full));
  await migrate(database.db, { migrationsFolder: folder });

  const ids = (await database.db.select({ id: workspace.id }).from(workspace)).map((w) => w.id).join("");
  expect(ids).toHaveLength(1500 * 12);
  // A modulo of a byte by 62 gives the first 8 characters 5 chances in 256 instead of 4: 15.6% of the characters
  // instead of the 12.9% of a uniform draw. 14% sits 10 standard deviations from both.
  const first = [...ids].filter((ch) => "01234567".includes(ch)).length / ids.length;
  expect(first).toBeLessThan(0.14);
  expect(first).toBeGreaterThan(0.118);
});

async function withAuth() {
  const database = await freshDb();
  await runMigrations(database);
  const auth = createAuth({ database, baseUrl: "http://tf.test", secret: "test-secret-test-secret-test-secret-0123" });
  return { database, auth };
}

test("createAccount creates exactly one Default workspace, with a base62 id", async () => {
  const { database, auth } = await withAuth();
  const created = await createAccount(auth, { name: "Ada", email: "ada@example.com", password: "correct horse battery", role: "admin" });
  const rows = await workspacesOf(database, created.id);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ name: "Personnel", color: "blue", role: "owner" });
  expect(rows[0].id).toMatch(/^[0-9A-Za-z]{12}$/);
});

test("the Default workspace follows the language of the user at creation", async () => {
  const { database, auth } = await withAuth();
  const created = await createAccount(auth, { name: "Ada", email: "ada@example.com", password: "correct horse battery", role: "admin" });
  await database.db.update(user).set({ locale: "en" }).where(eq(user.id, created.id));
  const other = await database.db.transaction((tx) => createDefaultWorkspace(tx, created.id, "en"));
  expect((await workspacesOf(database, created.id)).map((w) => w.name).sort()).toEqual(["Personal", "Personnel"]);
  expect(other).toMatch(/^[0-9A-Za-z]{12}$/);
});

test("deleting a user removes the membership and the workspaces left without member", async () => {
  const { database, auth } = await withAuth();
  const ada = await createAccount(auth, { name: "Ada", email: "ada@example.com", password: "correct horse battery", role: "admin" });
  const bob = await createAccount(auth, { name: "Bob", email: "bob@example.com", password: "correct horse battery", role: "user" });
  const [adaOwn] = await workspacesOf(database, ada.id);
  const [bobOwn] = await workspacesOf(database, bob.id);
  // A workspace that Bob also belongs to.
  await database.db.insert(workspaceMember).values({ workspaceId: adaOwn.id, userId: bob.id, role: "owner" });
  await database.db.update(user).set({ lastWorkspaceId: adaOwn.id }).where(eq(user.id, bob.id));

  await deleteUser(database, ada.id);

  expect(await database.db.select().from(user).where(eq(user.id, ada.id))).toHaveLength(0);
  expect(await database.db.select().from(workspaceMember).where(eq(workspaceMember.userId, ada.id))).toHaveLength(0);
  // Shared: survives, with Bob as its member.
  expect(await database.db.select().from(workspace).where(eq(workspace.id, adaOwn.id))).toHaveLength(1);
  expect((await workspacesOf(database, bob.id)).map((w) => w.id).sort()).toEqual([adaOwn.id, bobOwn.id].sort());

  await deleteUser(database, bob.id);
  expect(await database.db.select().from(workspace)).toHaveLength(0);
});

test("the last used workspace becomes null when the workspace disappears", async () => {
  const { database, auth } = await withAuth();
  const ada = await createAccount(auth, { name: "Ada", email: "ada@example.com", password: "correct horse battery", role: "admin" });
  const [own] = await workspacesOf(database, ada.id);
  await database.db.update(user).set({ lastWorkspaceId: own.id }).where(eq(user.id, ada.id));
  await database.db.delete(workspace).where(eq(workspace.id, own.id));
  const [row] = await database.db.select().from(user).where(eq(user.id, ada.id));
  expect(row.lastWorkspaceId).toBeNull();
});

test("a failing Default workspace does not break account creation: the password is linked and / recreates it", async () => {
  const { database, auth } = await withAuth();
  await database.db.execute(sql`CREATE FUNCTION refuse_workspace() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`);
  await database.db.execute(sql`CREATE TRIGGER refuse BEFORE INSERT ON workspace FOR EACH ROW EXECUTE FUNCTION refuse_workspace()`);
  const created = await createAccount(auth, { name: "Ada", email: "ada@example.com", password: "correct horse battery", role: "admin" });
  const accounts = await database.db.select().from(account).where(eq(account.userId, created.id));
  expect(accounts.map((a) => a.providerId)).toEqual(["credential"]);
  expect(await workspacesOf(database, created.id)).toHaveLength(0);
  await database.db.execute(sql`DROP TRIGGER refuse ON workspace`);
  const id = await resolveHomeWorkspace(database, created.id);
  expect((await workspacesOf(database, created.id)).map((w) => w.id)).toEqual([id]);
});

test("the Default workspace and its membership are created together or not at all", async () => {
  const { database, auth } = await withAuth();
  const created = await createAccount(auth, { name: "Ada", email: "ada@example.com", password: "correct horse battery", role: "admin" });
  await database.db.delete(workspace);
  await database.db.execute(sql`CREATE FUNCTION refuse_member() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`);
  await database.db.execute(sql`CREATE TRIGGER refuse BEFORE INSERT ON workspace_member FOR EACH ROW EXECUTE FUNCTION refuse_member()`);
  await expect(createDefaultWorkspace(database.db, created.id, "fr")).rejects.toThrow();
  expect(await database.db.select().from(workspace)).toHaveLength(0);
});
