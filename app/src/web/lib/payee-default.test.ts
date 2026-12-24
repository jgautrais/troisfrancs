import { describe, expect, test } from "bun:test";
import { NOT_FILED, type CategoryNode, type Filing } from "./category-manage";
import { applyPayee, fillFromPayee, type FillChange } from "./payee-default";

const tree: CategoryNode[] = [
  { id: "food", name: "Food", swatch: "blue", operationCount: 0, subcategories: [{ id: "bread", categoryId: "food", name: "Bread", operationCount: 0 }] },
  { id: "home", name: "Home", swatch: "teal", operationCount: 0, subcategories: [] },
];
const to = (defaultCategoryId: string | null, defaultSubcategoryId: string | null = null) => ({ defaultCategoryId, defaultSubcategoryId });
const bakery = to("food", "bread");
const landlord = to("home");
const plain = to(null);
const bread: Filing = { categoryId: "food", subcategoryId: "bread" };
const home: Filing = { categoryId: "home", subcategoryId: null };

describe("the category filled from the payee", () => {
  test("an empty filing takes the default of the payee chosen", () => {
    expect(fillFromPayee({ filing: NOT_FILED, auto: false }, bakery, tree)).toEqual({ filing: bread, auto: true, changed: "filled" });
  });
  test("a payee without default fills nothing", () => {
    expect(fillFromPayee({ filing: NOT_FILED, auto: false }, plain, tree)).toEqual({ filing: NOT_FILED, auto: false, changed: null });
  });
  test("an automatic filing follows the payee", () => {
    expect(fillFromPayee({ filing: bread, auto: true }, landlord, tree)).toEqual({ filing: home, auto: true, changed: "filled" });
  });
  test("an automatic filing is emptied by a payee without default, or by no payee", () => {
    for (const payee of [plain, null]) expect(fillFromPayee({ filing: bread, auto: true }, payee, tree)).toEqual({ filing: NOT_FILED, auto: false, changed: "emptied" });
  });
  test("an automatic filing the next payee shares is not said to change", () => {
    expect(fillFromPayee({ filing: bread, auto: true }, bakery, tree)).toEqual({ filing: bread, auto: true, changed: null });
  });
  test("a filing chosen by hand, or stored, is never replaced nor emptied", () => {
    for (const payee of [bakery, plain, null]) expect(fillFromPayee({ filing: home, auto: false }, payee, tree)).toEqual({ filing: home, auto: false, changed: null });
  });
  test("a default that is no longer in the tree is not put back", () => {
    expect(fillFromPayee({ filing: NOT_FILED, auto: false }, to("gone"), tree)).toEqual({ filing: NOT_FILED, auto: false, changed: null });
    expect(fillFromPayee({ filing: NOT_FILED, auto: false }, to("food", "gone"), tree)).toEqual({ filing: { categoryId: "food", subcategoryId: null }, auto: true, changed: "filled" });
  });
  test("while the tree loads, the default is filled as it is", () => {
    expect(fillFromPayee({ filing: NOT_FILED, auto: false }, bakery, null)).toEqual({ filing: bread, auto: true, changed: "filled" });
  });
});

test("the fill is applied to the fields of the form, and the last change is kept to be said", () => {
  const form = { filing: NOT_FILED as Filing, filingAuto: false, filled: null as FillChange };
  applyPayee(form, bakery, tree);
  expect(form).toEqual({ filing: bread, filingAuto: true, filled: "filled" });
  // Nothing changes: what was said last still stands.
  applyPayee(form, bakery, tree);
  expect(form.filled).toBe("filled");
  applyPayee(form, null, tree);
  expect(form).toEqual({ filing: NOT_FILED, filingAuto: false, filled: "emptied" });
});
