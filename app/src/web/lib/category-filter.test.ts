import { describe, expect, test } from "bun:test";
import { DEFAULT_VIEW, type View } from "./account-view";
import { facetRows, facetValue, reconcileCategoryFilter } from "./category-filter";
import type { CategoryNode } from "./category-manage";

const tree: CategoryNode[] = [
  { id: "cA", name: "Santé", swatch: "blue", operationCount: 3, subcategories: [{ id: "sA1", categoryId: "cA", name: "Pharmacie", operationCount: 2 }, { id: "sA2", categoryId: "cA", name: "Ostéo", operationCount: 1 }] },
  { id: "cB", name: "Maison", swatch: "teal", operationCount: 0, subcategories: [] },
];
const view = (change: Partial<View>): View => ({ ...DEFAULT_VIEW, ...change });

describe("reconcileCategoryFilter", () => {
  test("a view without category facet is untouched", () => {
    const v = view({});
    expect(reconcileCategoryFilter(v, tree)).toBe(v);
    expect(reconcileCategoryFilter(view({ category: "none" }), tree).category).toBe("none");
  });

  test("an unknown category drops the whole facet", () => {
    expect(reconcileCategoryFilter(view({ category: "gone", subcategory: "sA1" }), tree)).toEqual(view({}));
  });

  test("a subcategory outside the chosen category drops only the subcategory", () => {
    expect(reconcileCategoryFilter(view({ category: "cB", subcategory: "sA1" }), tree)).toEqual(view({ category: "cB" }));
  });

  test("`no subcategory` is kept with a known category, and goes with an unknown one", () => {
    const none = view({ category: "cA", subcategory: "none" });
    expect(reconcileCategoryFilter(none, tree)).toBe(none);
    expect(reconcileCategoryFilter(view({ category: "gone", subcategory: "none" }), tree)).toEqual(DEFAULT_VIEW);
  });

  test("a coherent pair is kept", () => {
    const v = view({ category: "cA", subcategory: "sA2", page: 3 });
    expect(reconcileCategoryFilter(v, tree)).toBe(v);
  });
});

describe("facetValue", () => {
  test("the four states of the button", () => {
    expect(facetValue(view({}), tree)).toEqual({ kind: "all" });
    expect(facetValue(view({ category: "none" }), tree)).toEqual({ kind: "none" });
    expect(facetValue(view({ category: "cA" }), tree)).toEqual({ kind: "category", category: tree[0], subcategory: null });
    expect(facetValue(view({ category: "cA", subcategory: "sA1" }), tree)).toEqual({ kind: "category", category: tree[0], subcategory: tree[0].subcategories[0] });
  });
});

describe("facetRows", () => {
  const shape = (rows: ReturnType<typeof facetRows>) => rows.map((r) => `${r.kind}${"category" in r ? ":" + r.category.name : ""}${"subcategory" in r ? ">" + r.subcategory.name : ""}${r.checked ? "*" : ""}`);

  test("nothing chosen: all (checked), none, the categories, no subcategory", () => {
    expect(shape(facetRows(view({}), tree))).toEqual(["all*", "none", "category:Santé", "category:Maison"]);
  });

  test("only the chosen category unfolds its subcategories", () => {
    expect(shape(facetRows(view({ category: "cA" }), tree))).toEqual(["all", "none", "category:Santé*", "subcategory:Santé>Pharmacie", "subcategory:Santé>Ostéo", "category:Maison"]);
    expect(shape(facetRows(view({ category: "cA", subcategory: "sA2" }), tree))).toEqual(["all", "none", "category:Santé", "subcategory:Santé>Pharmacie", "subcategory:Santé>Ostéo*", "category:Maison"]);
  });

  test("no category: the option is checked", () => {
    expect(shape(facetRows(view({ category: "none" }), tree))[1]).toBe("none*");
  });
});
