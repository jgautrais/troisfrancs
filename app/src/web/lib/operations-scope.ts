/**
 * The account and currency facets of the page of all the operations, over the accounts of the workspace: which
 * currencies there are (the currency filter shows only when there are several), and keeping the two facets coherent.
 */
import { changeFilter, type View } from "./account-view";

interface AccountRef {
  id: string;
  currency: string;
}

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
  const known = accounts.find((a) => a.id === view.account);
  const account = view.account !== "" && (!known || (currency !== "" && known.currency !== currency)) ? "" : view.account;
  return currency === view.currency && account === view.account ? view : { ...view, currency, account };
}

/** The currency facet changed ("" for all): back to page 1; an account of another currency cannot stay. */
export function chooseCurrency(view: View, currency: string, accounts: readonly AccountRef[]): View {
  const kept = accounts.find((a) => a.id === view.account);
  return changeFilter(view, { currency, account: kept && (currency === "" || kept.currency === currency) ? view.account : "" });
}

/** The account facet changed ("" for all): back to page 1. */
export const chooseAccount = (view: View, account: string): View => changeFilter(view, { account });

/** The account a new operation starts on: the one filtered on, else the first one the account filter offers. */
export const defaultNewAccountId = (view: View, accounts: readonly AccountRef[]): string => view.account || accountChoices(view, accounts)[0]?.id || "";
