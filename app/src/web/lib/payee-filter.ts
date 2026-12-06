import { NO_PAYEE, type View } from "./account-view";
import type { FacetOption, FacetToken } from "./facet";
import type { Payee } from "./payees-api";

/** The address names a payee that no longer exists (or one of another workspace): the filter goes, silently. */
export function reconcilePayeeFilter(view: View, payees: readonly Payee[]): View {
  if (view.payee === "" || view.payee === NO_PAYEE) return view;
  return payees.some((p) => p.id === view.payee) ? view : { ...view, payee: "" };
}

/** The rows of the payee filter: "All", "No payee" (with its count when known), then the payees in the order the API gave (name, accents ignored). */
export function payeeOptions(view: View, payees: readonly Payee[], texts: { all: string; none: string }, noPayeeCount?: number): FacetOption[] {
  return [
    { key: "all", kind: "all", label: texts.all, search: texts.all, checked: view.payee === "", value: "" },
    { key: "none", kind: "none", label: texts.none, search: texts.none, count: noPayeeCount, checked: view.payee === NO_PAYEE, value: NO_PAYEE },
    ...payees.map((p): FacetOption => ({ key: p.id, kind: "value", label: p.name, search: p.name, count: p.operationCount, checked: view.payee === p.id, value: p.id })),
  ];
}

/** The token of the field: the payee, or "No payee"; null for all. */
export function payeeToken(view: View, payees: readonly Payee[], noneText: string): FacetToken | null {
  if (view.payee === NO_PAYEE) return { label: noneText, none: true };
  const payee = payees.find((p) => p.id === view.payee);
  return payee ? { label: payee.name } : null;
}
