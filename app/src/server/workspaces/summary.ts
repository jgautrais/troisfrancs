import { Hono } from "hono";
import type { WorkspaceEnv } from "./routes";
import { isValidDay } from "../../shared/day";

/** Longest period the endpoint answers for (the interface asks for 12 months). */
const MAX_DAYS = 3660;

const invalid = { error: "invalid_query" } as const;

/** `GET /:id/summary?from&to&currency`: aggregated series of the workspace (see `OperationQueries.summary`). */
export function summaryRoutes() {
  const routes = new Hono<WorkspaceEnv>();
  routes.get("/:id/summary", async (c) => {
    const from = c.req.query("from");
    const to = c.req.query("to");
    const currency = c.req.query("currency");
    if (!isValidDay(from) || !isValidDay(to) || from > to || !currency || !/^[A-Z]{3}$/.test(currency)) return c.json(invalid, 400);
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > MAX_DAYS) return c.json(invalid, 400);
    return c.json({ from, to, currency, rows: await c.get("scope").operations.summary({ from, to, currency }) });
  });
  return routes;
}
