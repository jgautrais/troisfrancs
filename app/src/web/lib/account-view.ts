/**
 * The view of the operations table (page, sort, filters) as a plain value, and its two spellings:
 * the address of the page (`?page=2&sort=amount...`, only what differs from the default) and the
 * query of the API. The address is the single source: reloading or sharing it gives the same view.
 */
import { isValidDay as isDay } from "../../shared/day";
import { PAGE_MAX } from "../../shared/pagination";
import { endOfMonth } from "./dashboard";

export const PAGE_SIZE = 50;
const SEARCH_MAX = 200;

export type SortKey = "date" | "amount" | "description";
export type SortDir = "asc" | "desc";
export type ClearedFilter = "all" | "yes" | "no";
export type DirectionFilter = "all" | "in" | "out";
/** The Type filter: every row, the ordinary operations only, or the transfers only. */
export type TypeFilter = "all" | "operation" | "transfer";

export interface View {
  page: number;
  sort: SortKey;
  dir: SortDir;
  /** "YYYY-MM-DD" or "" (no bound). */
  from: string;
  to: string;
  cleared: ClearedFilter;
  /** Only the operations whose amount is estimated (`?est=1`). */
  estimated: boolean;
  direction: DirectionFilter;
  q: string;
  /** One category facet: "" (all), `NO_CATEGORY` (operations with no category) or a category id. */
  category: string;
  /** A subcategory id, only together with a category id (a category filter includes its subcategories). */
  subcategory: string;
  /** One payee facet: "" (all), `NO_PAYEE` (operations with no payee) or a payee id. */
  payee: string;
  /** Page of all the operations only: account ids, none meaning all of them (at most `ACCOUNTS_MAX`, no duplicate). */
  accounts: string[];
  /** Page of all the operations only: "" (all) or a currency code ("EUR"). */
  currency: string;
  /** Page of all the operations only: all rows, the ordinary operations or the transfers. */
  type: TypeFilter;
}

/** The value of the payee facet (and of the API's `payeeId`) for the operations with no payee. */
export const NO_PAYEE = "none";

/** The value of the category facet (and of the API's `categoryId`) for the operations with no category. */
export const NO_CATEGORY = "none";

/** The value of the subcategory facet (and of the API's `subcategoryId`) for the operations of the category that have no subcategory. */
export const NO_SUBCATEGORY = "none";

/** Most accounts the address (and the API) holds. */
export const ACCOUNTS_MAX = 100;

export const DEFAULT_VIEW: View = { page: 1, sort: "date", dir: "desc", from: "", to: "", cleared: "all", estimated: false, direction: "all", q: "", category: "", subcategory: "", payee: "", accounts: [], currency: "", type: "all" };

const ID_SHAPE = /^[0-9A-Za-z]{1,40}$/;

const SORTS: SortKey[] = ["date", "amount", "description"];
const DIRS: SortDir[] = ["asc", "desc"];
const CLEARED: ClearedFilter[] = ["all", "yes", "no"];
const DIRECTIONS: DirectionFilter[] = ["all", "in", "out"];
const TYPES: TypeFilter[] = ["all", "operation", "transfer"];

const oneOf = <T extends string>(list: T[], value: string | null, fallback: T): T => list.find((x) => x === value) ?? fallback;

const CURRENCY_SHAPE = /^[A-Z]{3}$/;

/** The account ids of an address (`account=a&account=b`): well-formed, without duplicate, `ACCOUNTS_MAX` at most. */
export function parseAccounts(params: URLSearchParams): string[] {
  return [...new Set(params.getAll("account").filter((id) => ID_SHAPE.test(id)))].slice(0, ACCOUNTS_MAX);
}

/**
 * The view an address (`location.search`) stands for; any value the API would refuse is replaced by the default.
 * The account, currency and type facets exist only on the page of all the operations (`portfolio`): the page of one account ignores them.
 */
export function parseView(search: string, { portfolio = false, defaultTo = "" }: { portfolio?: boolean; defaultTo?: string } = {}): View {
  const params = new URLSearchParams(search);
  const page = params.get("page") ?? "";
  const from = params.get("from") ?? "";
  // No `to` at all: the default upper date (when the page has one, and unless it would end before `from`). `to=` alone: no bound, on purpose.
  const to = params.has("to") ? (params.get("to") ?? "") : isDay(defaultTo) && !(isDay(from) && from > defaultTo) ? defaultTo : "";
  const rawCategory = params.get("category") ?? "";
  const category = rawCategory === NO_CATEGORY || ID_SHAPE.test(rawCategory) ? rawCategory : "";
  const rawSubcategory = params.get("subcategory") ?? "";
  // A subcategory means its category: alone, or with "no category", it cannot hold.
  const subcategory = category !== "" && category !== NO_CATEGORY && (rawSubcategory === NO_SUBCATEGORY || ID_SHAPE.test(rawSubcategory)) ? rawSubcategory : "";
  const rawPayee = params.get("payee") ?? "";
  const payee = rawPayee === NO_PAYEE || ID_SHAPE.test(rawPayee) ? rawPayee : "";
  const rawCurrency = params.get("currency") ?? "";
  return {
    page: /^\d{1,9}$/.test(page) && Number(page) >= 1 && Number(page) <= PAGE_MAX ? Number(page) : 1,
    sort: oneOf(SORTS, params.get("sort"), DEFAULT_VIEW.sort),
    dir: oneOf(DIRS, params.get("dir"), DEFAULT_VIEW.dir),
    from: isDay(from) ? from : "",
    to: isDay(to) ? to : "",
    cleared: oneOf(CLEARED, params.get("cleared"), "all"),
    estimated: params.get("est") === "1",
    direction: oneOf(DIRECTIONS, params.get("direction"), "all"),
    q: (params.get("q") ?? "").slice(0, SEARCH_MAX),
    category,
    subcategory,
    payee,
    accounts: portfolio ? parseAccounts(params) : [],
    currency: portfolio && CURRENCY_SHAPE.test(rawCurrency) ? rawCurrency : "",
    type: portfolio ? oneOf(TYPES, params.get("type"), "all") : "all",
  };
}

/** The default upper date of the pages of operations (all of them, or one account's): the last day of the month after the month of `today` ("YYYY-MM-DD"). */
export function defaultOperationsTo(today: string): string {
  const [y, m] = today.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-01`;
  return endOfMonth(next);
}

/**
 * The address query of a view: `""` for the default view, else `?` and only the fields that differ.
 * With a `defaultTo`, a view whose `to` is that date writes none, and a view with no `to` writes `to=` (all dates, on purpose).
 */
export function viewSearch(view: View, { defaultTo }: { defaultTo?: string } = {}): string {
  const params = new URLSearchParams();
  for (const key of ["page", "sort", "dir", "from", "to", "cleared", "estimated", "direction", "q", "category", "subcategory", "payee", "accounts", "currency", "type"] as const) {
    if (key === "accounts") for (const id of view.accounts) params.append("account", id);
    else if (key === "to" && defaultTo !== undefined) {
      if (view.to !== defaultTo) params.set("to", view.to);
    }
    else if (key === "estimated") {
      if (view.estimated) params.set("est", "1");
    }
    else if (view[key] !== DEFAULT_VIEW[key]) params.set(key, String(view[key]));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** A filter changed: the page numbers of the old result mean nothing, so go back to page 1. */
export function changeFilter(view: View, change: Partial<Pick<View, "from" | "to" | "cleared" | "estimated" | "direction" | "q" | "category" | "subcategory" | "payee" | "accounts" | "currency" | "type">>): View {
  return { ...view, ...change, page: 1 };
}

/** The category facet changed (a category, or "no category", with an optional subcategory of it): back to page 1. */
export const chooseCategory = (view: View, category: string, subcategory = ""): View =>
  changeFilter(view, { category, subcategory: category === "" || category === NO_CATEGORY ? "" : subcategory });

/** The payee facet changed (a payee id, `NO_PAYEE` or "" for all): back to page 1. */
export const choosePayee = (view: View, payee: string): View => changeFilter(view, { payee });

export const changePage = (view: View, page: number): View => ({ ...view, page });

/** A click on a column header: the same column flips, a new one starts ascending (descending for the amount). */
export function sortBy(view: View, sort: SortKey): View {
  if (view.sort === sort) {
    return { ...view, dir: view.dir === "asc" ? "desc" : "asc", page: 1 };
  }
  return { ...view, sort, dir: sort === "amount" ? "desc" : "asc", page: 1 };
}

export const clearFilters = (view: View): View => ({ ...DEFAULT_VIEW, sort: view.sort, dir: view.dir });

/** The view a page of operations opens on: no filter, newest first, page 1, up to `defaultTo` (see `defaultOperationsTo`). */
export const defaultView = (defaultTo: string): View => ({ ...DEFAULT_VIEW, to: defaultTo });

/** Whether `view` is the default one: its address is empty. */
export const isDefaultView = (view: View, defaultTo: string): boolean => viewSearch(view, { defaultTo }) === "";

export function activeFilterCount(view: View): number {
  return [view.from, view.to].filter(Boolean).length + (view.cleared !== "all" ? 1 : 0) + (view.estimated ? 1 : 0) + (view.direction !== "all" ? 1 : 0) + (view.q.trim() ? 1 : 0) + (view.category !== "" ? 1 : 0) + (view.payee !== "" ? 1 : 0) + (view.accounts.length > 0 ? 1 : 0) + (view.currency !== "" ? 1 : 0) + (view.type !== "all" ? 1 : 0);
}

/**
 * Whether the list is grouped by day: sorted by date and not filtered. An upper date alone (the default of the pages, or
 * one the person chose) never cuts a day in two, so it keeps the grouping.
 */
export function groupsByDay(view: View): boolean {
  return view.sort === "date" && activeFilterCount({ ...view, to: "" }) === 0;
}

/** The API computes the balance of each row only by date and unfiltered: the column exists only then. An upper date does not change a row's balance. */
export const showsRunningBalance = (view: View): boolean => view.sort === "date" && activeFilterCount({ ...view, to: "" }) === 0;

/**
 * Query string of `GET /api/workspaces/<id>/operations`: for one account, or (`accountId` undefined) for all of them,
 * narrowed by the account (one `accountId` each) and currency facets of the view. `today` (the browser's day) asks for the "Budget remaining" lines.
 */
export function apiQuery(accountId: string | undefined, view: View, today?: string): string {
  const params = new URLSearchParams();
  const accounts = accountId === undefined ? view.accounts : [accountId];
  for (const id of accounts) params.append("accountId", id);
  // The page of all the operations never shows the running balance of an account: the server need not compute it.
  if (accounts.length > 0 && accountId === undefined) params.set("balance", "no");
  for (const [key, value] of [["sort", view.sort], ["dir", view.dir], ["page", String(view.page)], ["pageSize", String(PAGE_SIZE)]]) params.set(key, value);
  if (accountId === undefined && view.currency) params.set("currency", view.currency);
  if (view.from) params.set("from", view.from);
  if (view.to) params.set("to", view.to);
  if (view.cleared !== "all") params.set("cleared", view.cleared);
  if (view.estimated) params.set("estimated", "true");
  if (view.direction !== "all") params.set("direction", view.direction);
  if (view.q.trim()) params.set("q", view.q.trim());
  if (view.category) params.set("categoryId", view.category);
  if (view.subcategory) params.set("subcategoryId", view.subcategory);
  if (view.payee) params.set("payeeId", view.payee);
  if (accountId === undefined && view.type !== "all") params.set("type", view.type);
  if (today !== undefined) params.set("today", today);
  return params.toString();
}
