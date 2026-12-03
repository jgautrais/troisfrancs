import { expect, test } from "bun:test";
import { compareCategories, compareSubcategories, sortTree } from "./category-order";

test("categories go by swatch rank in the palette, then by name without case nor accents", () => {
  const cats = [
    { name: "Zèbre", swatch: "blue" },
    { name: "Autre", swatch: "slate" },
    { name: "école", swatch: "blue" },
    { name: "Banque", swatch: "teal" },
    { name: "alpha", swatch: "blue" },
  ];
  expect([...cats].sort(compareCategories).map((c) => c.name)).toEqual(["alpha", "école", "Zèbre", "Banque", "Autre"]);
});

test("an unknown swatch goes last", () => {
  const cats = [{ name: "A", swatch: "nope" }, { name: "B", swatch: "slate" }];
  expect([...cats].sort(compareCategories).map((c) => c.name)).toEqual(["B", "A"]);
});

test("subcategories go by name without case nor accents", () => {
  const subs = [{ name: "Zinc" }, { name: "été" }, { name: "Eau" }, { name: "autre" }];
  expect([...subs].sort(compareSubcategories).map((s) => s.name)).toEqual(["autre", "Eau", "été", "Zinc"]);
});

test("sortTree orders both levels and does not mutate its input", () => {
  const tree = [
    { name: "B", swatch: "teal", subcategories: [{ name: "z" }, { name: "a" }] },
    { name: "A", swatch: "blue", subcategories: [] },
  ];
  const sorted = sortTree(tree);
  expect(sorted.map((c) => c.name)).toEqual(["A", "B"]);
  expect(sorted[1].subcategories.map((s) => s.name)).toEqual(["a", "z"]);
  expect(tree.map((c) => c.name)).toEqual(["B", "A"]);
});
