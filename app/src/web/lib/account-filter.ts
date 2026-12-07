/**
 * The Account filter of the page of all the operations: the rows and the tokens of the shared token filter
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

/** The rows over `offered`: "All accounts", then each account with its colour; those in `selected` are checked, `All` when none is. */
export function accountRows(selected: readonly string[], offered: readonly AccountRef[], allText: string): FacetOption[] {
  return [
    { key: "all", kind: "all", label: allText, search: allText, checked: selected.length === 0, value: "" },
    ...offered.map((a): FacetOption => ({ key: a.id, kind: "value", label: a.name, search: a.name, swatch: a.color, checked: selected.includes(a.id), value: a.id })),
  ];
}

/** The rows of the Operations page: the accounts of the chosen currency (all of them without one). */
export const accountFilterOptions = (view: View, accounts: readonly AccountRef[], allText: string): FacetOption[] => accountRows(view.accounts, accountChoices(view, accounts), allText);

/** The tokens of the field, in the order chosen: each account with its colour and its id; none for all. */
export const accountFilterTokens = (view: View, accounts: readonly AccountRef[]) => accountTokens(view.accounts, accounts);

/** The tokens of a selection of account ids. */
export function accountTokens(selected: readonly string[], accounts: readonly AccountRef[]): (FacetToken & { id: string })[] {
  return selected.flatMap((id) => {
    const account = accounts.find((a) => a.id === id);
    return account ? [{ id, label: account.name, swatch: account.color }] : [];
  });
}
