/** Links from a counter ("12 transactions") to the Operations page showing exactly those operations. */
import { DEFAULT_VIEW, NO_CATEGORY, viewSearch, type ClearedFilter, type SortDir, type SortKey } from "./account-view";
import { operationsPath } from "./routes";

export interface OperationsFilter {
  /** A category id, or `NO_CATEGORY` for the operations with no category. */
  category?: string;
  /** A subcategory id (needs a category id). */
  subcategory?: string;
  payee?: string;
  /** Only the cleared (`yes`) or the not cleared (`no`) operations. */
  cleared?: ClearedFilter;
  sort?: SortKey;
  dir?: SortDir;
}

/** Never a date: the address names its own `to` (empty: no bound), so the default upper date of the page never hides a future operation the counter counts. */
const NO_DEFAULT_TO = "never";

/** The address of the page of all the operations, filtered like a counter counts: every date, every state. */
export function operationsFilterHref(workspaceId: string, filter: OperationsFilter): string {
  const category = filter.category ?? "";
  const subcategory = category === "" || category === NO_CATEGORY ? "" : (filter.subcategory ?? "");
  return `${operationsPath(workspaceId)}${viewSearch({ ...DEFAULT_VIEW, category, subcategory, payee: filter.payee ?? "", cleared: filter.cleared ?? DEFAULT_VIEW.cleared, sort: filter.sort ?? DEFAULT_VIEW.sort, dir: filter.dir ?? DEFAULT_VIEW.dir }, { defaultTo: NO_DEFAULT_TO })}`;
}
