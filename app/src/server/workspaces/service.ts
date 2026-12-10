import { and, eq, exists, sql } from "drizzle-orm";
import type { Database } from "../db";
import { user, workspace, workspaceMember } from "../db/schema";
import { generateId } from "../ids";
import { DEFAULT_SWATCH, SWATCHES, type Swatch } from "../swatches";
import { createDefaultWorkspace, OWNER_ROLE } from "../workspaces";

export const NAME_MAX = 40;
export const WORKSPACES_MAX = 20;

export interface WorkspaceView {
  id: string;
  name: string;
  color: string;
}

export type Failure = { error: string; status: 400 | 404 | 409 | 422 };
export type Outcome<T> = { ok: true; value: T } | ({ ok: false } & Failure);

/** `raw` as a plain object (neither null nor an array), or the 400 `error`. */
export function parseObject(raw: unknown, error: string): Outcome<Record<string, unknown>> {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? { ok: true, value: raw as Record<string, unknown> } : { ok: false, error, status: 400 };
}

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Trimmed name, or null when it is not a string of 1 to 40 characters. */
export function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= NAME_MAX ? name : null;
}

/** The first swatch, in palette order, that none of the user's workspaces uses; the first one when all are used. */
export function pickDefaultSwatch(used: readonly string[]): Swatch {
  return SWATCHES.find((s) => !used.includes(s)) ?? DEFAULT_SWATCH;
}

const collator = new Intl.Collator("en", { sensitivity: "base" });

type Tx = Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];

/** Runs `fn` with the user's row locked, so two requests of one user cannot both pass a limit or uniqueness check. */
function forUser<T>({ db }: Database, userId: string, fn: (tx: Tx) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
    return fn(tx);
  });
}

async function listOf(tx: Pick<Database["db"], "select">, userId: string): Promise<WorkspaceView[]> {
  const rows = await tx
    .select({ id: workspace.id, name: workspace.name, color: workspace.color })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.userId, userId));
  return rows.sort((a, b) => collator.compare(a.name, b.name) || a.name.localeCompare(b.name));
}

export async function listWorkspaces(database: Database, userId: string) {
  const [workspaces, [row]] = await Promise.all([
    listOf(database.db, userId),
    database.db.select({ last: user.lastWorkspaceId }).from(user).where(eq(user.id, userId)),
  ]);
  return { workspaces, lastWorkspaceId: row?.last ?? null };
}

export function createWorkspace(database: Database, userId: string, input: { name?: unknown; color?: unknown }) {
  const name = cleanName(input.name);
  if (!name) return Promise.resolve(fail("invalid_name", 400));
  if (input.color !== undefined && !SWATCHES.includes(input.color as Swatch)) return Promise.resolve(fail("invalid_color", 400));
  return forUser(database, userId, async (tx): Promise<Outcome<WorkspaceView>> => {
    const existing = await listOf(tx, userId);
    if (existing.length >= WORKSPACES_MAX) return fail("limit_reached", 409);
    if (existing.some((w) => sameName(w.name, name))) return fail("name_taken", 409);
    const color = (input.color as Swatch | undefined) ?? pickDefaultSwatch(existing.map((w) => w.color));
    const id = generateId();
    await tx.insert(workspace).values({ id, name, color });
    await tx.insert(workspaceMember).values({ workspaceId: id, userId, role: OWNER_ROLE });
    return { ok: true, value: { id, name, color } };
  });
}

/** Renames and/or recolours a workspace of the user (404 when it is not one of theirs). */
export function updateWorkspace(database: Database, userId: string, id: string, input: { name?: unknown; color?: unknown }) {
  const changes: Partial<{ name: string; color: string }> = {};
  if (input.name !== undefined) {
    const name = cleanName(input.name);
    if (!name) return Promise.resolve(fail("invalid_name", 400));
    changes.name = name;
  }
  if (input.color !== undefined) {
    if (!SWATCHES.includes(input.color as Swatch)) return Promise.resolve(fail("invalid_color", 400));
    changes.color = input.color as string;
  }
  if (Object.keys(changes).length === 0) return Promise.resolve(fail("nothing_to_change", 400));
  return forUser(database, userId, async (tx): Promise<Outcome<WorkspaceView>> => {
    const existing = await listOf(tx, userId);
    const current = existing.find((w) => w.id === id);
    if (!current) return fail("workspace_not_found", 404);
    if (changes.name && existing.some((w) => w.id !== id && sameName(w.name, changes.name!))) return fail("name_taken", 409);
    await tx.update(workspace).set({ ...changes, updatedAt: new Date() }).where(eq(workspace.id, id));
    return { ok: true, value: { ...current, ...changes } };
  });
}

/** Deletes a workspace for good (cascade), after the typed name matches (case and surrounding spaces ignored); never the user's last one. */
export function deleteWorkspace(database: Database, userId: string, id: string, typedName: unknown) {
  return forUser(database, userId, async (tx): Promise<Outcome<null>> => {
    const existing = await listOf(tx, userId);
    const current = existing.find((w) => w.id === id);
    if (!current) return fail("workspace_not_found", 404);
    if (existing.length <= 1) return fail("last_workspace", 409);
    if (typeof typedName !== "string" || typedName.trim().toLowerCase() !== current.name.toLowerCase()) return fail("name_mismatch", 400);
    await tx.delete(workspace).where(eq(workspace.id, id));
    return { ok: true, value: null };
  });
}

/**
 * Saves the last used workspace, only while the user is still a member of it: a workspace deleted meanwhile would
 * break the foreign key. False when nothing was saved.
 */
export async function setLastWorkspace(database: Database, userId: string, id: string): Promise<boolean> {
  const rows = await database.db
    .update(user)
    .set({ lastWorkspaceId: id })
    .where(
      and(
        eq(user.id, userId),
        exists(
          database.db
            .select({ one: sql`1` })
            .from(workspaceMember)
            .where(and(eq(workspaceMember.workspaceId, id), eq(workspaceMember.userId, userId))),
        ),
      ),
    )
    .returning({ id: user.id });
  return rows.length > 0;
}

/**
 * Where `/` leads: the last used workspace when the user still belongs to it, else the first one in alphabetical
 * order. A user without any workspace (the Default workspace hook failed) gets a new Default workspace.
 */
export function resolveHomeWorkspace(database: Database, userId: string): Promise<string> {
  return forUser(database, userId, async (tx) => {
    const [workspaces, [row]] = await Promise.all([
      listOf(tx, userId),
      tx.select({ last: user.lastWorkspaceId, locale: user.locale }).from(user).where(eq(user.id, userId)),
    ]);
    const last = workspaces.find((w) => w.id === row?.last);
    if (last) return last.id;
    if (workspaces.length > 0) return workspaces[0].id;
    return createDefaultWorkspace(tx, userId, row?.locale);
  });
}
