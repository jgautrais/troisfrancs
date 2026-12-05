import { NO_CATEGORY, type View } from "./account-view";
import type { CategoryNode, SubcategoryNode } from "./category-manage";

/** The tree has no category of that id any more (deleted, or an address from another workspace): the filter goes. */
export function reconcileCategoryFilter(view: View, tree: readonly CategoryNode[]): View {
  if (view.category === "" || view.category === NO_CATEGORY) return view;
  const category = tree.find((c) => c.id === view.category);
  if (!category) return { ...view, category: "", subcategory: "" };
  if (view.subcategory !== "" && !category.subcategories.some((s) => s.id === view.subcategory)) return { ...view, subcategory: "" };
  return view;
}

export type FacetValue =
  | { kind: "all" }
  | { kind: "none" }
  | { kind: "category"; category: CategoryNode; subcategory: SubcategoryNode | null };

/** What the facet button shows: assumes `reconcileCategoryFilter` ran, and falls back to "all" for an unknown id. */
export function facetValue(view: View, tree: readonly CategoryNode[]): FacetValue {
  if (view.category === NO_CATEGORY) return { kind: "none" };
  const category = tree.find((c) => c.id === view.category);
  if (!category) return { kind: "all" };
  return { kind: "category", category, subcategory: category.subcategories.find((s) => s.id === view.subcategory) ?? null };
}

export type FacetRow =
  | { kind: "all"; checked: boolean }
  | { kind: "none"; checked: boolean }
  | { kind: "category"; category: CategoryNode; checked: boolean }
  /** Only under the chosen category (the category row itself stands for the whole category). */
  | { kind: "subcategory"; category: CategoryNode; subcategory: SubcategoryNode; checked: boolean };

/** The rows of the filter menu: "All", "No category", the categories; only the chosen one unfolds its subcategories. */
export function facetRows(view: View, tree: readonly CategoryNode[]): FacetRow[] {
  const rows: FacetRow[] = [
    { kind: "all", checked: view.category === "" },
    { kind: "none", checked: view.category === NO_CATEGORY },
  ];
  for (const category of tree) {
    const chosen = category.id === view.category;
    rows.push({ kind: "category", category, checked: chosen && view.subcategory === "" });
    if (chosen && category.subcategories.length > 0) {
      for (const subcategory of category.subcategories) rows.push({ kind: "subcategory", category, subcategory, checked: subcategory.id === view.subcategory });
    }
  }
  return rows;
}
