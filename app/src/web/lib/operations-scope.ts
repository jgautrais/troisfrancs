/**
 * The account and currency facets of the page of all the operations, over the accounts of the workspace: which
 * currencies there are (the currency filter shows only when there are several), and keeping the two facets coherent.
 */
import { changeFilter, type View } from "./account-view";

interface AccountRef {
  id: string;
  currency: string;
}

/** The ids that are accounts of the workspace (of the currency, when there is one). */
const keepAccounts = (ids: readonly string[], currency: string, accounts: readonly AccountRef[]): string[] =>
  ids.filter((id) => accounts.some((a) => a.id === id && (currency === "" || a.currency === currency)));

/** The distinct currencies of the accounts, alphabetical. */
export function currenciesOf(accounts: readonly AccountRef[]): string[] {
  return [...new Set(accounts.map((a) => a.currency))].sort();
}

/** The accounts the account filter offers: those of the chosen currency, all of them without one. */
export function accountChoices<T extends AccountRef>(view: View, accounts: readonly T[]): T[] {
  return view.currency === "" ? [...accounts] : accounts.filter((a) => a.currency === view.currency);
}

/**
 * An address naming an account or a currency the workspace does not have (or not together): the facet goes. So does the
 * currency of a single-currency portfolio: its selector is hidden, so the person could never remove it.
 */
export function reconcileScopeFilters(view: View, accounts: readonly AccountRef[]): View {
  const currency = view.currency !== "" && (currenciesOf(accounts).length < 2 || !accounts.some((a) => a.currency === view.currency)) ? "" : view.currency;
  const kept = keepAccounts(view.accounts, currency, accounts);
  return currency === view.currency && kept.length === view.accounts.length ? view : { ...view, currency, accounts: kept };
}

/** The currency facet changed ("" for all): back to page 1; the accounts of another currency cannot stay. */
export function chooseCurrency(view: View, currency: string, accounts: readonly AccountRef[]): View {
  return changeFilter(view, { currency, accounts: keepAccounts(view.accounts, currency, accounts) });
}

/** An account added to the selection, or taken out of it when it is in: back to page 1. */
export const toggleAccount = (view: View, account: string): View =>
  changeFilter(view, { accounts: view.accounts.includes(account) ? view.accounts.filter((id) => id !== account) : [...view.accounts, account] });

/** Every account again (no selection): back to page 1. */
export const clearAccounts = (view: View): View => changeFilter(view, { accounts: [] });

/** The account a new operation starts on: the first one filtered on, else the first one the account filter offers. */
export const defaultNewAccountId = (view: View, accounts: readonly AccountRef[]): string => view.accounts[0] || accountChoices(view, accounts)[0]?.id || "";
