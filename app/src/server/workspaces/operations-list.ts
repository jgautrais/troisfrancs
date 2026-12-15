import { Hono } from "hono";
import type { OperationListQuery } from "./scoped";
import type { WorkspaceEnv } from "./routes";
import { isValidDay as isDay } from "../../shared/day";
import { PAGE_MAX } from "../../shared/pagination";
import { ownsAccounts, parseAccountIds } from "./account-ids";
import { budgetListLines } from "./budget-lines";

export const OPERATIONS_PAGE_SIZE_DEFAULT = 50;
export const OPERATIONS_PAGE_SIZE_MAX = 50;
const SEARCH_MAX = 200;
const ID_MAX = 64;

const SORTS = ["date", "amount", "description"] as const;
const DIRS = ["asc", "desc"] as const;
const CLEARED = ["all", "yes", "no"] as const;
const ESTIMATED = ["all", "true"] as const;
const DIRECTIONS = ["in", "out"] as const;
const TYPES = ["operation", "transfer"] as const;

const invalid = { error: "invalid_query" } as const;

const oneOf = <T extends string>(list: readonly T[], value: string): T | undefined => list.find((x) => x === value);

const integer = (value: string, min: number, max: number): number | undefined =>
  /^\d{1,9}$/.test(value) && Number(value) >= min && Number(value) <= max ? Number(value) : undefined;

/** The query string as an `OperationListQuery`, or undefined when a value is outside what the API accepts. */
export function parseOperationsQuery(params: URLSearchParams): Omit<OperationListQuery, "runningBalance"> | undefined {
  const get = (name: string) => params.get(name) ?? undefined;
  const sort = get("sort") === undefined ? "date" : oneOf(SORTS, get("sort")!);
  const dir = get("dir") === undefined ? "desc" : oneOf(DIRS, get("dir")!);
  const cleared = get("cleared") === undefined ? "all" : oneOf(CLEARED, get("cleared")!);
  const estimated = get("estimated") === undefined ? "all" : oneOf(ESTIMATED, get("estimated")!);
  const direction = get("direction") === undefined ? null : (oneOf(DIRECTIONS, get("direction")!) ?? undefined);
  const type = get("type") === undefined ? null : (oneOf(TYPES, get("type")!) ?? undefined);
  const page = get("page") === undefined ? 1 : integer(get("page")!, 1, PAGE_MAX);
  const pageSize =
    get("pageSize") === undefined ? OPERATIONS_PAGE_SIZE_DEFAULT : integer(get("pageSize")!, 1, OPERATIONS_PAGE_SIZE_MAX);
  const from = get("from");
  const to = get("to");
  const q = get("q");
  const accountIds = parseAccountIds(params);
  const categoryId = get("categoryId");
  const subcategoryId = get("subcategoryId");
  const payeeId = get("payeeId");
  const currency = get("currency");
  if (!sort || !dir || !cleared || !estimated || direction === undefined || type === undefined || !page || !pageSize) return undefined;
  if ((from !== undefined && !isDay(from)) || (to !== undefined && !isDay(to))) return undefined;
  if (q !== undefined && q.length > SEARCH_MAX) return undefined;
  if (accountIds === "invalid") return undefined;
  if (payeeId === "" || (payeeId?.length ?? 0) > ID_MAX) return undefined;
  if (currency !== undefined && !/^[A-Z]{3}$/.test(currency)) return undefined;
  if (categoryId === "" || subcategoryId === "") return undefined;
  if ((categoryId?.length ?? 0) > ID_MAX || (subcategoryId?.length ?? 0) > ID_MAX) return undefined;
  return {
    accountIds,
    categoryId,
    subcategoryId,
    currency,
    payeeId,
    from,
    to,
    cleared: cleared === "all" ? undefined : cleared === "yes",
    estimated: estimated === "true" ? true : undefined,
    direction: direction ?? undefined,
    type: type ?? undefined,
    q: q ? q : undefined,
    sort,
    dir,
    page,
    pageSize,
  };
}

/** `GET /:id/operations`: filtered, sorted, paginated operations of the workspace (see `OperationListQuery`). */
export function operationsListRoutes() {
  const routes = new Hono<WorkspaceEnv>();
  routes.get("/:id/operations", async (c) => {
    const query = parseOperationsQuery(new URL(c.req.url).searchParams);
    const balance = new URL(c.req.url).searchParams.get("balance");
    // `today` (the browser's day) asks for the "Budget remaining" lines; a bad one is a 400, none means no line.
    const today = new URL(c.req.url).searchParams.get("today") ?? undefined;
    if (!query || (balance !== null && balance !== "no") || (today !== undefined && !isDay(today))) return c.json(invalid, 400);
    const scope = c.get("scope");
    if (query.accountIds !== undefined && !(await ownsAccounts(scope.accounts, query.accountIds))) {
      return c.json({ error: "account_not_found" }, 404);
    }
    // The balance of a row only means something in the whole account, in date order, unfiltered; an upper date `to` is no
    // filter here (the balance of a row does not depend on the rows after it). `payeeId` is left to
    // `list`: an identifier it ignores (unknown, foreign) is no filter.
    // `balance=no`: the caller never shows it (the page of all the operations), so it is not computed.
    const wantsRunningBalance =
      balance !== "no" &&
      query.accountIds?.length === 1 &&
      query.sort === "date" &&
      query.from === undefined &&
      query.cleared === undefined &&
      query.estimated === undefined &&
      query.direction === undefined &&
      query.q === undefined &&
      query.categoryId === undefined &&
      query.subcategoryId === undefined &&
      query.type === undefined &&
      query.currency === undefined;
    // Started now, awaited by `list` once the operations are counted.
    const budgetLines = budgetListLines(scope, query, today);
    const { rows, total, dayTotals, hasRunningBalance, budgetLines: lines } = await scope.operations.list({ ...query, runningBalance: wantsRunningBalance, budgetLines });
    return c.json({ operations: rows, budgetLines: lines, total, dayTotals, page: query.page, pageSize: query.pageSize, hasRunningBalance });
  });
  return routes;
}

