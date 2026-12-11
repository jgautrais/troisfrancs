/** The links of the Summary: each figure opens the page of all the operations, filtered through its address. */
import { NO_CATEGORY, NO_SUBCATEGORY, DEFAULT_VIEW, viewSearch } from "./account-view";
import { endOfMonth } from "./dashboard";
import { operationsPath } from "./routes";

export interface Drill {
  currency: string;
  /** The accounts the Summary counts; absent or empty: all of them. */
  accounts?: readonly string[];
  /** "YYYY-MM": that month entire. Else `from` and `to` (the whole period). */
  month?: string;
  from?: string;
  to?: string;
  /** Absent: every category. `null`: the operations without category. */
  categoryId?: string | null;
  /** Absent: the whole category. `null`: the operations of the category without subcategory (needs a category id). */
  subcategoryId?: string | null;
  /** Absent: both directions. */
  direction?: "in" | "out";
  /** "transfer": only the transfers (no category: a transfer has none). */
  type?: "transfer";
}

/** Never a date: the address always names its own `to` (a bound, or `to=` for none), so the default upper date of the page never applies to it. */
const NO_DEFAULT_TO = "never";

/** The address of the Operations page showing exactly the operations a figure of the Summary adds up (estimated ones included: the page counts what the figure counts). */
export function drillHref(workspaceId: string, drill: Drill): string {
  const from = drill.month ? `${drill.month}-01` : (drill.from ?? "");
  const to = drill.month ? endOfMonth(`${drill.month}-01`) : (drill.to ?? "");
  const category = drill.categoryId === undefined ? "" : (drill.categoryId ?? NO_CATEGORY);
  const subcategory = category === "" || drill.categoryId === null || drill.subcategoryId === undefined ? "" : (drill.subcategoryId ?? NO_SUBCATEGORY);
  const search = viewSearch({ ...DEFAULT_VIEW, from, to, category, subcategory, direction: drill.direction ?? "all", accounts: [...(drill.accounts ?? [])], currency: drill.currency, type: drill.type ?? "all" }, { defaultTo: NO_DEFAULT_TO });
  return `${operationsPath(workspaceId)}${search}`;
}
