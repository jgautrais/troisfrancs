import { Hono } from "hono";
import type { WorkspaceEnv } from "./routes";
import { isValidDay } from "../../shared/day";

/** Longest period the endpoint answers for (the interface asks for 12 months). */
const MAX_DAYS = 3660;

const invalid = { error: "invalid_query" } as const;

/** `GET /:id/summary?from&to[&currency]`: aggregated series of the workspace (see `OperationQueries.summary`), with the years and currencies it has operations in. */
export function summaryRoutes() {
  const routes = new Hono<WorkspaceEnv>();
  routes.get("/:id/summary", async (c) => {
    const from = c.req.query("from");
    const to = c.req.query("to");
    const asked = c.req.query("currency");
    if (!isValidDay(from) || !isValidDay(to) || from > to || (asked !== undefined && !/^[A-Z]{3}$/.test(asked))) return c.json(invalid, 400);
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > MAX_DAYS) return c.json(invalid, 400);
    const operations = c.get("scope").operations;
    // Without a currency: the one with the most operations (none in an empty workspace).
    const [facets, rows] = await (async () => {
      if (asked !== undefined) return Promise.all([operations.summaryFacets(), operations.summary({ from, to, currency: asked })]);
      const facets = await operations.summaryFacets();
      const first = facets.currencies[0]?.currency;
      return [facets, first === undefined ? [] : await operations.summary({ from, to, currency: first })] as const;
    })();
    const currency = asked ?? facets.currencies[0]?.currency ?? null;
    return c.json({ from, to, currency, rows, ...facets });
  });
  return routes;
}
