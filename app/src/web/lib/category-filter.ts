import { NO_CATEGORY, NO_SUBCATEGORY, type View } from "./account-view";
import type { CategoryNode, SubcategoryNode } from "./category-manage";
import type { FacetOption, FacetToken } from "./facet";

/** The tree has no category of that id any more (deleted, or an address from another workspace): the filter goes. */
export function reconcileCategoryFilter(view: View, tree: readonly CategoryNode[]): View {
  if (view.category === "" || view.category === NO_CATEGORY) return view;
  const category = tree.find((c) => c.id === view.category);
  if (!category) return { ...view, category: "", subcategory: "" };
  if (view.subcategory !== "" && view.subcategory !== NO_SUBCATEGORY && !category.subcategories.some((s) => s.id === view.subcategory)) return { ...view, subcategory: "" };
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

/** What a category row chooses: the category value ("" all, `NO_CATEGORY` or an id) and a subcategory id. */
export interface CategoryChoice {
  category: string;
  subcategory: string;
}

/**
 * The rows of the category filter. Without a query they are `facetRows` (only the chosen category unfolds); while
 * typing every subcategory is searchable, as "Category › Subcategory".
 */
export function categoryOptions(view: View, tree: readonly CategoryNode[], texts: { all: string; none: string; noSubcategory?: string }, typing: boolean, uncategorizedCount?: number): FacetOption<CategoryChoice>[] {
  const head: FacetOption<CategoryChoice>[] = [
    { key: "all", kind: "all", label: texts.all, search: texts.all, checked: view.category === "", value: { category: "", subcategory: "" } },
    { key: "none", kind: "none", label: texts.none, search: texts.none, count: uncategorizedCount, checked: view.category === NO_CATEGORY, value: { category: NO_CATEGORY, subcategory: "" } },
  ];
  const rows: FacetOption<CategoryChoice>[] = [];
  const chosenOf = (c: CategoryNode, s?: SubcategoryNode) => (s ? view.category === c.id && view.subcategory === s.id : view.category === c.id && view.subcategory === "");
  for (const category of tree) {
    rows.push({ key: `c:${category.id}`, kind: "value", label: category.name, search: category.name, count: category.operationCount, swatch: category.swatch, checked: chosenOf(category), value: { category: category.id, subcategory: "" } });
    if (typing || category.id === view.category) {
      for (const sub of category.subcategories) {
        rows.push({
          key: `s:${sub.id}`,
          kind: "value",
          label: typing ? `${category.name} › ${sub.name}` : sub.name,
          search: `${category.name} › ${sub.name}`,
          count: sub.operationCount,
          swatch: category.swatch,
          indent: !typing,
          checked: chosenOf(category, sub),
          value: { category: category.id, subcategory: sub.id },
        });
      }
      // The operations of the category left without subcategory: one more row at the end of its subcategories.
      if (texts.noSubcategory && category.subcategories.length > 0) {
        const left = category.operationCount - category.subcategories.reduce((sum, s) => sum + s.operationCount, 0);
        rows.push({
          key: `n:${category.id}`,
          kind: "value",
          label: typing ? `${category.name} › ${texts.noSubcategory}` : texts.noSubcategory,
          search: `${category.name} › ${texts.noSubcategory}`,
          count: left,
          swatch: category.swatch,
          indent: !typing,
          checked: view.category === category.id && view.subcategory === NO_SUBCATEGORY,
          value: { category: category.id, subcategory: NO_SUBCATEGORY },
        });
      }
    }
  }
  return [...head, ...rows];
}

/** The token of the field: the category (and its subcategory, or "no subcategory"), "No category"; null for all. */
export function categoryToken(view: View, tree: readonly CategoryNode[], noneText: string, noSubcategoryText = ""): FacetToken | null {
  const value = facetValue(view, tree);
  if (value.kind === "none") return { label: noneText, none: true };
  if (value.kind === "all") return null;
  if (view.subcategory === NO_SUBCATEGORY && noSubcategoryText) {
    return { label: `${value.category.name} › ${noSubcategoryText}`, parts: [value.category.name, noSubcategoryText], swatch: value.category.swatch };
  }
  const sub = value.subcategory;
  return { label: sub ? `${value.category.name} › ${sub.name}` : value.category.name, parts: sub ? [value.category.name, sub.name] : undefined, swatch: value.category.swatch };
}
