import { Hono } from "hono";
import type { WorkspaceEnv } from "./routes";
import { isValidDay } from "../../shared/day";
import { ownsAccounts, parseAccountIds } from "./account-ids";
import { isProjected, revisionAt } from "../../shared/budget-remainder";
import { horizonOf } from "../../shared/recurrence";
import { utcToday } from "./schedules";
import { projectedRemainders, withRemainders } from "./budget-tracking";

/** Longest period the endpoint answers for (the interface asks for 12 months). */
const MAX_DAYS = 3660;

const invalid = { error: "invalid_query" } as const;

/** `GET /:id/summary?from&to[&currency][&accountId=…][&today]`: aggregated series of the workspace (of the accounts named by the repeated `accountId`, else of all) (see `OperationQueries.summary`), and, when a selection is named, the net of the transfers crossing its border (`transfers`), with the years and currencies it has operations in, and `recurrenceHorizon`: the last day the recurring operations are created up to, when a Schedule goes on past it (else null). */
export function summaryRoutes() {
  const routes = new Hono<WorkspaceEnv>();
  routes.get("/:id/summary", async (c) => {
    const from = c.req.query("from");
    const to = c.req.query("to");
    const asked = c.req.query("currency");
    if (!isValidDay(from) || !isValidDay(to) || from > to || (asked !== undefined && !/^[A-Z]{3}$/.test(asked))) return c.json(invalid, 400);
    const accountIds = parseAccountIds(new URL(c.req.url).searchParams);
    if (accountIds === "invalid") return c.json(invalid, 400);
    // The day the Budget remainders start from: the browser's; the server's UTC day when a client does not send it.
    const todayParam = c.req.query("today");
    if (todayParam !== undefined && !isValidDay(todayParam)) return c.json(invalid, 400);
    const today = todayParam ?? utcToday();
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > MAX_DAYS) return c.json(invalid, 400);
    const scope = c.get("scope");
    // An account of another workspace is as unknown as a missing one. One of another currency adds no row.
    if (accountIds !== undefined && !(await ownsAccounts(scope.accounts, accountIds))) return c.json({ error: "account_not_found" }, 404);
    const operations = scope.operations;
    // Without a currency: the one with the most operations (none in an empty workspace).
    const empty = { rows: [], transfers: [] };
    const remaindersOf = (currency: string) => projectedRemainders(scope, { today, from, to, currency, accountIds });
    const [facets, series, remainders] = await (async () => {
      if (asked !== undefined) return Promise.all([operations.summaryFacets(), operations.summary({ from, to, currency: asked, accountIds, today }), remaindersOf(asked)]);
      const facets = await operations.summaryFacets();
      const first = facets.currencies[0]?.currency;
      return first === undefined ? ([facets, empty, []] as const) : ([facets, ...(await Promise.all([operations.summary({ from, to, currency: first, accountIds, today }), remaindersOf(first)]))] as const);
    })();
    // The day up to which the Occurrences exist while a Schedule keeps going past it (the daily refill extends them); null when
    // none does. Only read: the Summary never creates an Occurrence.
    const horizon = horizonOf(today);
    const goesOn = (await scope.schedules.list()).some((s) => s.endDate === null || s.endDate > horizon);
    const currency = asked ?? facets.currencies[0]?.currency ?? null;
    // The remainders of the Projected Budgets in the cells of their category (dated the last day of their month: only the months
    // that end inside the period); a Projected Budget that is still active at the horizon also asks for the notice.
    const horizonMonth = horizon.slice(0, 7);
    const budgetsGoOn = (await scope.budgets.list()).some((b) => {
      const atHorizon = revisionAt(b.revisions, horizonMonth);
      return atHorizon !== undefined && atHorizon.active && isProjected(atHorizon);
    });
    const recurrenceHorizon = goesOn || budgetsGoOn ? horizon : null;
    // `accountIds`: the selection as applied (null: every account). `years` and `currencies` always cover the whole workspace.
    return c.json({ from, to, currency, accountIds: accountIds ?? null, ...series, rows: withRemainders(series.rows, remainders), ...facets, recurrenceHorizon });
  });
  return routes;
}
