import { and, eq } from "drizzle-orm";
import { Hono, type Context, type Next } from "hono";
import type { createAuth } from "../auth";
import type { Database } from "../db";
import { workspace, workspaceMember } from "../db/schema";
import { createScope, type WorkspaceScope } from "./scoped";
import { createWorkspace, deleteWorkspace, listWorkspaces, setLastWorkspace, updateWorkspace, type Outcome } from "./service";

export type WorkspaceEnv = {
  Variables: { userId: string; workspace: { id: string; name: string; color: string }; scope: WorkspaceScope };
};

/** Same body for a workspace that does not exist and one that belongs to someone else. */
export const WORKSPACE_NOT_FOUND = { error: "workspace_not_found" } as const;

/**
 * `/api/workspaces`: the user's own workspaces (list, create) and, under `/:id`, everything that lives in one.
 * The middleware on `/:id/*` (the workspace itself included) is the isolation: session required (401), membership checked (404 otherwise,
 * whatever the role: an administrator gets no exception), then the workspace and its scope are put in the context.
 */
export function workspaceRoutes(deps: { database: Database; auth: ReturnType<typeof createAuth>; baseUrl: string }) {
  const { database, auth } = deps;
  const appOrigin = new URL(deps.baseUrl).origin;
  const routes = new Hono<WorkspaceEnv>();

  // The session cookie rides on any request a page of another site makes (a form can send `text/plain` with it):
  // a request that changes data must come from the app itself and be JSON.
  routes.use("*", async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") return next();
    if (c.req.header("origin") !== appOrigin) return c.json({ error: "forbidden_origin" }, 403);
    const type = c.req.header("content-type");
    if (type && !/^application\/json\s*(;|$)/i.test(type)) return c.json({ error: "unsupported_media_type" }, 415);
    return next();
  });

  routes.use("*", async (c, next) => {
    const current = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!current) return c.json({ error: "unauthorized" }, 401);
    c.set("userId", current.user.id);
    return next();
  });

  const resolve = async (c: Context<WorkspaceEnv>, next: Next) => {
    const id = c.req.param("id") ?? "";
    const [row] = await database.db
      .select({ id: workspace.id, name: workspace.name, color: workspace.color })
      .from(workspaceMember)
      .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
      .where(and(eq(workspaceMember.workspaceId, id), eq(workspaceMember.userId, c.get("userId"))));
    if (!row) return c.json(WORKSPACE_NOT_FOUND, 404);
    c.set("workspace", row);
    c.set("scope", createScope(database, row.id));
    return next();
  };
  // `/:id/*` also matches `/:id`: registering both would run the check twice.
  routes.use("/:id/*", resolve);

  const respond = <T>(c: Context<WorkspaceEnv>, out: Outcome<T>, status: 200 | 201 = 200) =>
    out.ok ? c.json(out.value, status) : c.json({ error: out.error }, out.status);
  const body = (c: Context<WorkspaceEnv>) =>
    c.req.json().then(
      (b): Record<string, unknown> => (b && typeof b === "object" ? b : {}),
      (): Record<string, unknown> => ({}),
    );

  routes.get("/", async (c) => c.json(await listWorkspaces(database, c.get("userId"))));
  routes.post("/", async (c) => respond(c, await createWorkspace(database, c.get("userId"), await body(c)), 201));

  routes.get("/:id", (c) => c.json(c.get("workspace")));
  routes.patch("/:id", async (c) =>
    respond(c, await updateWorkspace(database, c.get("userId"), c.get("workspace").id, await body(c))),
  );
  routes.delete("/:id", async (c) =>
    respond(c, await deleteWorkspace(database, c.get("userId"), c.get("workspace").id, (await body(c)).name)),
  );
  routes.post("/:id/last-used", async (c) => {
    if (!(await setLastWorkspace(database, c.get("userId"), c.get("workspace").id))) return c.json(WORKSPACE_NOT_FOUND, 404);
    return c.json({ ok: true });
  });

  return routes;
}
