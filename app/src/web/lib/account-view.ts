/**
 * The view of the operations table (page, sort, filters) as a plain value, and its two spellings:
 * the address of the page (`?page=2&sort=amount...`, only what differs from the default) and the
 * query of the API. The address is the single source: reloading or sharing it gives the same view.
 */
export const PAGE_SIZE = 50;
const SEARCH_MAX = 200;

export type SortKey = "date" | "amount" | "description";
export type SortDir = "asc" | "desc";
export type ClearedFilter = "all" | "yes" | "no";
export type DirectionFilter = "all" | "in" | "out";

export interface View {
  page: number;
  sort: SortKey;
  dir: SortDir;
  /** "YYYY-MM-DD" or "" (no bound). */
  from: string;
  to: string;
  cleared: ClearedFilter;
  direction: DirectionFilter;
  q: string;
}

export const DEFAULT_VIEW: View = { page: 1, sort: "date", dir: "desc", from: "", to: "", cleared: "all", direction: "all", q: "" };

const SORTS: SortKey[] = ["date", "amount", "description"];
const DIRS: SortDir[] = ["asc", "desc"];
const CLEARED: ClearedFilter[] = ["all", "yes", "no"];
const DIRECTIONS: DirectionFilter[] = ["all", "in", "out"];

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const oneOf = <T extends string>(list: T[], value: string | null, fallback: T): T => list.find((x) => x === value) ?? fallback;

/** The view an address (`location.search`) stands for; any value the API would refuse is replaced by the default. */
export function parseView(search: string): View {
  const params = new URLSearchParams(search);
  const page = params.get("page") ?? "";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  return {
    page: /^\d{1,9}$/.test(page) && Number(page) >= 1 ? Number(page) : 1,
    sort: oneOf(SORTS, params.get("sort"), DEFAULT_VIEW.sort),
    dir: oneOf(DIRS, params.get("dir"), DEFAULT_VIEW.dir),
    from: isDay(from) ? from : "",
    to: isDay(to) ? to : "",
    cleared: oneOf(CLEARED, params.get("cleared"), "all"),
    direction: oneOf(DIRECTIONS, params.get("direction"), "all"),
    q: (params.get("q") ?? "").slice(0, SEARCH_MAX),
  };
}

/** The address query of a view: `""` for the default view, else `?` and only the fields that differ. */
export function viewSearch(view: View): string {
  const params = new URLSearchParams();
  for (const key of ["page", "sort", "dir", "from", "to", "cleared", "direction", "q"] as const) {
    if (view[key] !== DEFAULT_VIEW[key]) params.set(key, String(view[key]));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** A filter changed: the page numbers of the old result mean nothing, so go back to page 1. */
export function changeFilter(view: View, change: Partial<Pick<View, "from" | "to" | "cleared" | "direction" | "q">>): View {
  return { ...view, ...change, page: 1 };
}

export const changePage = (view: View, page: number): View => ({ ...view, page });

/** A click on a column header: the same column flips, a new one starts ascending (descending for the amount). */
export function sortBy(view: View, sort: SortKey): View {
  if (view.sort === sort) {
    return { ...view, dir: view.dir === "asc" ? "desc" : "asc", page: 1 };
  }
  return { ...view, sort, dir: sort === "amount" ? "desc" : "asc", page: 1 };
}

export const clearFilters = (view: View): View => ({ ...DEFAULT_VIEW, sort: view.sort, dir: view.dir });

export function activeFilterCount(view: View): number {
  return [view.from, view.to].filter(Boolean).length + (view.cleared !== "all" ? 1 : 0) + (view.direction !== "all" ? 1 : 0) + (view.q.trim() ? 1 : 0);
}

/** The API computes the balance of each row only by date and unfiltered: the column exists only then. */
export const showsRunningBalance = (view: View): boolean => view.sort === "date" && activeFilterCount(view) === 0;

/** Query string of `GET /api/workspaces/<id>/operations` for one account. */
export function apiQuery(accountId: string, view: View): string {
  const params = new URLSearchParams({ accountId, sort: view.sort, dir: view.dir, page: String(view.page), pageSize: String(PAGE_SIZE) });
  if (view.from) params.set("from", view.from);
  if (view.to) params.set("to", view.to);
  if (view.cleared !== "all") params.set("cleared", view.cleared);
  if (view.direction !== "all") params.set("direction", view.direction);
  if (view.q.trim()) params.set("q", view.q.trim());
  return params.toString();
}
