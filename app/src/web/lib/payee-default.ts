/** The category a payee brings to the form: what is filled, and when (the server never files anything by itself). */
import { NOT_FILED, type CategoryNode, type Filing } from "./category-manage";
import { reconcileFiling } from "./category-picker";
import type { PayeeNode } from "./payee-manage";

/** The filing of the form, and whether a payee filled it (and nothing was chosen since). */
export interface FormFiling {
  filing: Filing;
  auto: boolean;
}

export type FillChange = "filled" | "emptied" | null;

/** The default of a payee as a filing, checked against the tree when it is there. */
export function defaultFiling(payee: Pick<PayeeNode, "defaultCategoryId" | "defaultSubcategoryId"> | null, tree: readonly CategoryNode[] | null): Filing {
  if (!payee?.defaultCategoryId) return NOT_FILED;
  const filing = { categoryId: payee.defaultCategoryId, subcategoryId: payee.defaultSubcategoryId };
  return tree ? reconcileFiling(filing, tree) : filing;
}

/**
 * What the filing becomes when the user changes the payee (`null`: removed). An empty or automatic filing takes the
 * default of the new payee; a category chosen by hand, or stored on the item being edited, stays.
 */
export function fillFromPayee(
  current: FormFiling,
  payee: Pick<PayeeNode, "defaultCategoryId" | "defaultSubcategoryId"> | null,
  tree: readonly CategoryNode[] | null,
): FormFiling & { changed: FillChange } {
  if (current.filing.categoryId && !current.auto) return { ...current, changed: null };
  const filing = defaultFiling(payee, tree);
  const same = filing.categoryId === current.filing.categoryId && filing.subcategoryId === current.filing.subcategoryId;
  return { filing, auto: filing.categoryId !== null, changed: same ? null : filing.categoryId ? "filled" : "emptied" };
}

/** The fields of the form a change of payee acts on. */
export interface FilledForm {
  filing: Filing;
  /** The category was filled by the payee and nothing was chosen since. */
  filingAuto: boolean;
  /** The last change of the category a payee made. */
  filled: FillChange;
}

/** Applies `fillFromPayee` to the fields of the form. */
export function applyPayee(form: FilledForm, payee: Pick<PayeeNode, "defaultCategoryId" | "defaultSubcategoryId"> | null, tree: readonly CategoryNode[] | null): void {
  const next = fillFromPayee({ filing: form.filing, auto: form.filingAuto }, payee, tree);
  form.filing = next.filing;
  form.filingAuto = next.auto;
  if (next.changed) form.filled = next.changed;
}
