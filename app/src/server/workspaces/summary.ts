import { Hono } from "hono";
import type { WorkspaceEnv } from "./routes";
import { isValidDay } from "../../shared/day";
import { ownsAccounts, parseAccountIds } from "./account-ids";
import { horizonOf } from "../../shared/recurrence";
import { utcToday } from "./schedules";

/** Longest period the endpoint answers for (the interface asks for 12 months). */
const MAX_DAYS = 3660;

const invalid = { error: "invalid_query" } as const;

/** `GET /:id/summary?from&to[&currency][&accountId=…]`: aggregated series of the workspace (of the accounts named by the repeated `accountId`, else of all) (see `OperationQueries.summary`), and, when a selection is named, the net of the transfers crossing its border (`transfers`), with the years and currencies it has operations in, and `recurrenceHorizon`: the last day the recurring operations are created up to, when a Schedule goes on past it (else null). */
export function summaryRoutes() {
  const routes = new Hono<WorkspaceEnv>();
  routes.get("/:id/summary", async (c) => {
    const from = c.req.query("from");
    const to = c.req.query("to");
    const asked = c.req.query("currency");
    if (!isValidDay(from) || !isValidDay(to) || from > to || (asked !== undefined && !/^[A-Z]{3}$/.test(asked))) return c.json(invalid, 400);
    const accountIds = parseAccountIds(new URL(c.req.url).searchParams);
    if (accountIds === "invalid") return c.json(invalid, 400);
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > MAX_DAYS) return c.json(invalid, 400);
    const scope = c.get("scope");
    // An account of another workspace is as unknown as a missing one. One of another currency adds no row.
    if (accountIds !== undefined && !(await ownsAccounts(scope.accounts, accountIds))) return c.json({ error: "account_not_found" }, 404);
    const operations = scope.operations;
    // Without a currency: the one with the most operations (none in an empty workspace).
    const empty = { rows: [], transfers: [] };
    const [facets, series] = await (async () => {
      if (asked !== undefined) return Promise.all([operations.summaryFacets(), operations.summary({ from, to, currency: asked, accountIds })]);
      const facets = await operations.summaryFacets();
      const first = facets.currencies[0]?.currency;
      return [facets, first === undefined ? empty : await operations.summary({ from, to, currency: first, accountIds })] as const;
    })();
    // The day up to which the Occurrences exist while a Schedule keeps going past it (the daily refill extends them); null when
    // none does. Only read: the Summary never creates an Occurrence.
    const horizon = horizonOf(utcToday());
    const recurrenceHorizon = (await scope.schedules.list()).some((s) => s.endDate === null || s.endDate > horizon) ? horizon : null;
    const currency = asked ?? facets.currencies[0]?.currency ?? null;
    // `accountIds`: the selection as applied (null: every account). `years` and `currencies` always cover the whole workspace.
    return c.json({ from, to, currency, accountIds: accountIds ?? null, ...series, ...facets, recurrenceHorizon });
  });
  return routes;
}
