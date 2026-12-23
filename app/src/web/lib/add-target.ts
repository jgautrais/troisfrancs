import { parseView, defaultOperationsTo } from "./account-view";
import { sortAccounts, type Account } from "./accounts";
import { defaultNewAccountId, reconcileScopeFilters } from "./operations-scope";
import type { Route } from "./routes";

/** What a new transaction starts on. `transferSourceId` is empty when the page points to no Account in particular. */
export interface AddTarget {
  accountId: string;
  transferSourceId: string;
}

/**
 * The Account (and the source of a transfer) preselected for a transaction added from the page at `route`, whose address
 * carries `search`: the Account of the page; on the Operations page, the first Account filtered on, else the first of the
 * chosen Currency; anywhere else, the first Account in display order. `accounts` has at least one Account.
 */
export function addTarget(route: Route, search: string, accounts: readonly Account[], today: string): AddTarget {
  if (route.page === "account" && accounts.some((a) => a.id === route.accountId)) return { accountId: route.accountId, transferSourceId: route.accountId };
  if (route.page === "operations") {
    const view = parseView(search, { portfolio: true, defaultTo: defaultOperationsTo(today) });
    return { accountId: defaultNewAccountId(reconcileScopeFilters(view, accounts), accounts), transferSourceId: "" };
  }
  return { accountId: sortAccounts([...accounts])[0].id, transferSourceId: "" };
}
