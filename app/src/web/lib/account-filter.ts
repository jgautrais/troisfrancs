/**
 * The Account filter of the page of all the operations: the rows and the token of the shared token filter
 * (`TokenFilter`, DESIGN.md "Payees › Filters"), over the accounts of the chosen currency.
 */
import type { View } from "./account-view";
import type { FacetOption, FacetToken } from "./facet";
import { accountChoices } from "./operations-scope";

interface AccountRef {
  id: string;
  name: string;
  color: string;
  currency: string;
}

/** The rows: "All accounts", then the accounts of the chosen currency (all of them without one), each with its colour. */
export function accountFilterOptions(view: View, accounts: readonly AccountRef[], allText: string): FacetOption[] {
  return [
    { key: "all", kind: "all", label: allText, search: allText, checked: view.account === "", value: "" },
    ...accountChoices(view, accounts).map((a): FacetOption => ({ key: a.id, kind: "value", label: a.name, search: a.name, swatch: a.color, checked: view.account === a.id, value: a.id })),
  ];
}

/** The token of the field: the account and its colour; null for all. */
export function accountFilterToken(view: View, accounts: readonly AccountRef[]): FacetToken | null {
  const account = accounts.find((a) => a.id === view.account);
  return account ? { label: account.name, swatch: account.color } : null;
}
