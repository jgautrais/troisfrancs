import { eq, inArray, notExists, sql } from "drizzle-orm";
import type { Database } from "./db";
import { user, workspace, workspaceMember } from "./db/schema";
import { generateId } from "./ids";
import { DEFAULT_SWATCH } from "./swatches";

/** Only role for now. */
export const OWNER_ROLE = "owner";

/** Name of the Default workspace: English for "en", French otherwise (language not chosen yet included). */
export function defaultWorkspaceName(locale: string | null | undefined): string {
  return locale === "en" ? "Personal" : "Personnel";
}

type Db = Database["db"];
/** Either the database or a transaction of it. */
type Executor = Pick<Db, "transaction">;

/** Creates the Default workspace of a user, with the user as its owner. */
export async function createDefaultWorkspace(
  executor: Executor,
  userId: string,
  locale: string | null | undefined,
): Promise<string> {
  const id = generateId();
  // Together or not at all: a workspace without member could never be reached again.
  await executor.transaction(async (tx) => {
    await tx.insert(workspace).values({ id, name: defaultWorkspaceName(locale), color: DEFAULT_SWATCH });
    await tx.insert(workspaceMember).values({ workspaceId: id, userId, role: OWNER_ROLE });
  });
  return id;
}

/**
 * Deletes a user: the memberships go with it (cascade), then the workspaces left without any member.
 * A workspace that still has another member survives.
 */
export async function deleteUser({ db }: Database, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const owned = await tx
      .select({ id: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(eq(workspaceMember.userId, userId));
    await tx.delete(user).where(eq(user.id, userId));
    const ids = owned.map((row) => row.id);
    if (ids.length === 0) return;
    await tx
      .delete(workspace)
      .where(
        sql`${inArray(workspace.id, ids)} and ${notExists(
          tx.select({ one: sql`1` }).from(workspaceMember).where(eq(workspaceMember.workspaceId, workspace.id)),
        )}`,
      );
  });
}
