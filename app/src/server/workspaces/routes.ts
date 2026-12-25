import { and, eq } from "drizzle-orm";
import { Hono, type Context, type Next } from "hono";
import type { Sessions } from "../current-session";
import type { Database } from "../db";
import { workspace, workspaceMember } from "../db/schema";
import { userPreferences } from "../preferences";
import {
  createCategory,
  createSubcategory,
  deleteCategory,
  deleteSubcategory,
  categoryOverview,
  updateCategory,
  updateSubcategory,
} from "./categories";
import { trackActiveBudgets, trackBudgets } from "./budget-tracking";
import { createBudget, deleteBudget, getBudget, listBudgets, reviseBudget } from "./budgets";
import { createAccount, deleteAccount, listAccountsWithBalances, updateAccount } from "./financial-accounts";
import { createOperation } from "./operations";
import { editOperation, editTransfer, occurrenceScopes, removeOperation, listSchedulesAt, removeSchedule, removeTransfer, restoreOccurrence, restoreTransferOccurrence, scheduleScopes, stopSchedule, updateSchedule } from "./schedule-edits";
import { createRepeatedOperation, createSchedule, getSchedule, listSchedules, repeatOperation, utcToday } from "./schedules";
import { createPayee, deletePayee, listPayees, mergePayee, updatePayee } from "./payees";
import { operationsListRoutes } from "./operations-list";
import { exportRoutes, type ExportSettings } from "./export-routes";
import { summaryRoutes } from "./summary";
import { balanceSeriesRoutes } from "./balance-series";
import { createRepeatedTransfer, createTransfer } from "./transfers";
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
export function workspaceRoutes(deps: { database: Database; sessions: Sessions; version: string; today?: () => string; exports?: ExportSettings }) {
  const { database, sessions } = deps;
  const today = deps.today ?? utcToday;
  const routes = new Hono<WorkspaceEnv>();

  routes.use("*", async (c, next) => {
    const current = await sessions.current(c.req.raw.headers);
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

  routes.get("/:id/accounts", async (c) => {
    const scope = c.get("scope");
    // `lastCurrency` lets the creation form propose the same default as the server.
    const out = await listAccountsWithBalances(scope, { today: c.req.query("today"), until: c.req.query("until"), from: c.req.query("from") }, { transfersInNet: c.req.query("from") !== undefined && (await userPreferences(database, c.get("userId"))).transfersInNet });
    if (!out.ok) return c.json({ error: out.error }, out.status);
    return c.json({ ...out.value, lastCurrency: (await scope.accounts.lastCurrency()) ?? null });
  });
  routes.post("/:id/accounts", async (c) => respond(c, await createAccount(c.get("scope"), await body(c)), 201));
  routes.patch("/:id/accounts/:accountId", async (c) =>
    respond(c, await updateAccount(c.get("scope"), c.req.param("accountId"), await body(c))),
  );
  routes.delete("/:id/accounts/:accountId", async (c) => {
    const input = await body(c);
    return respond(c, await deleteAccount(c.get("scope"), c.req.param("accountId"), input.name, input.today));
  });

  routes.get("/:id/categories", async (c) => c.json(await categoryOverview(c.get("scope"))));
  routes.post("/:id/categories", async (c) => respond(c, await createCategory(c.get("scope"), await body(c)), 201));
  routes.patch("/:id/categories/:categoryId", async (c) =>
    respond(c, await updateCategory(c.get("scope"), c.req.param("categoryId"), await body(c))),
  );
  routes.delete("/:id/categories/:categoryId", async (c) =>
    respond(c, await deleteCategory(c.get("scope"), c.req.param("categoryId"))),
  );
  routes.post("/:id/categories/:categoryId/subcategories", async (c) =>
    respond(c, await createSubcategory(c.get("scope"), c.req.param("categoryId"), await body(c)), 201),
  );
  routes.patch("/:id/categories/:categoryId/subcategories/:subcategoryId", async (c) =>
    respond(c, await updateSubcategory(c.get("scope"), c.req.param("categoryId"), c.req.param("subcategoryId"), await body(c))),
  );
  routes.delete("/:id/categories/:categoryId/subcategories/:subcategoryId", async (c) =>
    respond(c, await deleteSubcategory(c.get("scope"), c.req.param("categoryId"), c.req.param("subcategoryId"))),
  );

  routes.get("/:id/budgets", async (c) => c.json(await listBudgets(c.get("scope"))));
  routes.get("/:id/budgets/dashboard", async (c) => respond(c, await trackActiveBudgets(c.get("scope"), { today: c.req.query("today") })));
  routes.get("/:id/budgets/tracking", async (c) => respond(c, await trackBudgets(c.get("scope"), { year: c.req.query("year"), today: c.req.query("today") })));
  routes.get("/:id/budgets/:budgetId/tracking", async (c) =>
    respond(c, await trackBudgets(c.get("scope"), { year: c.req.query("year"), today: c.req.query("today"), budgetId: c.req.param("budgetId") })),
  );
  routes.get("/:id/budgets/:budgetId", async (c) => respond(c, await getBudget(c.get("scope"), c.req.param("budgetId"))));
  routes.post("/:id/budgets", async (c) => respond(c, await createBudget(c.get("scope"), await body(c)), 201));
  routes.patch("/:id/budgets/:budgetId", async (c) => respond(c, await reviseBudget(c.get("scope"), c.req.param("budgetId"), await body(c))));
  routes.delete("/:id/budgets/:budgetId", async (c) => respond(c, await deleteBudget(c.get("scope"), c.req.param("budgetId"))));

  routes.get("/:id/payees", async (c) => c.json(await listPayees(c.get("scope"))));
  routes.post("/:id/payees", async (c) => respond(c, await createPayee(c.get("scope"), await body(c)), 201));
  routes.patch("/:id/payees/:payeeId", async (c) =>
    respond(c, await updatePayee(c.get("scope"), c.req.param("payeeId"), await body(c))),
  );
  routes.delete("/:id/payees/:payeeId", async (c) => respond(c, await deletePayee(c.get("scope"), c.req.param("payeeId"))));
  routes.post("/:id/payees/:payeeId/merge", async (c) => respond(c, await mergePayee(c.get("scope"), c.req.param("payeeId"), await body(c))));

  routes.post("/:id/operations", async (c) => {
    const input = await body(c);
    const scope = c.get("scope");
    if ("restore" in input) return respond(c, await restoreOccurrence(scope, input), 201);
    return respond(c, await ("repeat" in input ? createRepeatedOperation(scope, input, today()) : createOperation(scope, input)), 201);
  });
  routes.post("/:id/operations/:operationId/repeat", async (c) =>
    respond(c, await repeatOperation(c.get("scope"), c.req.param("operationId"), await body(c), today()), 201),
  );
  routes.get("/:id/schedules", async (c) => (c.req.query("today") === undefined ? c.json(await listSchedules(c.get("scope"))) : respond(c, await listSchedulesAt(c.get("scope"), c.req.query("today")))));
  routes.get("/:id/schedules/:scheduleId", async (c) => respond(c, await getSchedule(c.get("scope"), c.req.param("scheduleId"))));
  routes.post("/:id/schedules", async (c) => respond(c, await createSchedule(c.get("scope"), await body(c), today()), 201));
  routes.patch("/:id/schedules/:scheduleId", async (c) => respond(c, await updateSchedule(c.get("scope"), c.req.param("scheduleId"), await body(c), today())));
  routes.delete("/:id/schedules/:scheduleId", async (c) => respond(c, await removeSchedule(c.get("scope"), c.req.param("scheduleId"), c.req.query("today"))));
  routes.post("/:id/schedules/:scheduleId/stop", async (c) => respond(c, await stopSchedule(c.get("scope"), c.req.param("scheduleId"), c.req.query("today"))));
  routes.get("/:id/schedules/:scheduleId/scopes", async (c) => respond(c, await scheduleScopes(c.get("scope"), c.req.param("scheduleId"), c.req.query("today"))));
  routes.get("/:id/operations/:operationId/scopes", async (c) => respond(c, await occurrenceScopes(c.get("scope"), c.req.param("operationId"), c.req.query("today"))));
  routes.patch("/:id/operations/:operationId", async (c) =>
    respond(c, await editOperation(c.get("scope"), c.req.param("operationId"), await body(c), today())),
  );
  routes.delete("/:id/operations/:operationId", async (c) =>
    respond(c, await removeOperation(c.get("scope"), c.req.param("operationId"), { scope: c.req.query("scope"), today: c.req.query("today") })),
  );
  routes.post("/:id/transfers", async (c) => {
    const input = await body(c);
    const scope = c.get("scope");
    if ("restore" in input) return respond(c, await restoreTransferOccurrence(scope, input), 201);
    return respond(c, await ("repeat" in input ? createRepeatedTransfer(scope, input, today()) : createTransfer(scope, input)), 201);
  });
  routes.post("/:id/transfers/:transferId/repeat", async (c) => {
    const scope = c.get("scope");
    const found = await scope.transfers.get(c.req.param("transferId"));
    if (!found) return respond(c, { ok: false, error: "transfer_not_found", status: 404 });
    return respond(c, await repeatOperation(scope, found.sourceOperationId, await body(c), today()), 201);
  });
  routes.patch("/:id/transfers/:transferId", async (c) => respond(c, await editTransfer(c.get("scope"), c.req.param("transferId"), await body(c), today())));
  routes.delete("/:id/transfers/:transferId", async (c) =>
    respond(c, await removeTransfer(c.get("scope"), c.req.param("transferId"), { scope: c.req.query("scope"), today: c.req.query("today") })),
  );
  routes.route("/", operationsListRoutes());
  routes.route("/", summaryRoutes());
  routes.route("/", balanceSeriesRoutes());
  routes.route("/", exportRoutes({ database, today, version: deps.version, settings: deps.exports }));

  return routes;
}
