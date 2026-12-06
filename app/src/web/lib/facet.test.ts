import { describe, expect, test } from "bun:test";
import { FACET_MAX, filterFacet, type FacetOption } from "./facet";
import { DEFAULT_VIEW, type View } from "./account-view";
import { payeeOptions, payeeToken, reconcilePayeeFilter } from "./payee-filter";
import { categoryOptions, categoryToken } from "./category-filter";
import type { CategoryNode } from "./category-manage";
import type { Payee } from "./payees-api";

const view = (change: Partial<View>): View => ({ ...DEFAULT_VIEW, ...change });
const payees: Payee[] = [
  { id: "p1", name: "Boulangerie", operationCount: 4, unlabelledCount: 0 },
  { id: "p2", name: "Café du coin", operationCount: 12, unlabelledCount: 1 },
  { id: "p3", name: "Le café bleu", operationCount: 0, unlabelledCount: 0 },
];
const texts = { all: "Tous", none: "Sans" };
const tree: CategoryNode[] = [
  { id: "cA", name: "Santé", swatch: "blue", operationCount: 3, subcategories: [{ id: "sA1", categoryId: "cA", name: "Pharmacie", operationCount: 2 }, { id: "sA2", categoryId: "cA", name: "Ostéo", operationCount: 1 }] },
  { id: "cB", name: "Maison", swatch: "teal", operationCount: 0, subcategories: [{ id: "sB1", categoryId: "cB", name: "Santé du jardin", operationCount: 0 }] },
];

describe("payee filter rows", () => {
  test("all, none, then the payees in the order given, each with its count", () => {
    const rows = payeeOptions(view({}), payees, texts);
    expect(rows.map((r) => r.label)).toEqual(["Tous", "Sans", "Boulangerie", "Café du coin", "Le café bleu"]);
    expect(rows[3].count).toBe(12);
    expect(rows.map((r) => r.checked)).toEqual([true, false, false, false, false]);
  });
  test("the none row carries the count of operations without payee when it is known", () => {
    expect(payeeOptions(view({}), payees, texts)[1].count).toBeUndefined();
    expect(payeeOptions(view({}), payees, texts, 7)[1].count).toBe(7);
    expect(payeeOptions(view({}), payees, texts, 0)[1].count).toBe(0);
  });
  test("the chosen row is checked, and is the token", () => {
    expect(payeeOptions(view({ payee: "p2" }), payees, texts).find((r) => r.checked)?.label).toBe("Café du coin");
    expect(payeeOptions(view({ payee: "none" }), payees, texts).find((r) => r.checked)?.key).toBe("none");
    expect(payeeToken(view({ payee: "p2" }), payees, "Sans")).toEqual({ label: "Café du coin" });
    expect(payeeToken(view({ payee: "none" }), payees, "Sans")).toEqual({ label: "Sans", none: true });
    expect(payeeToken(view({}), payees, "Sans")).toBeNull();
  });
  test("an address naming an unknown payee drops the filter, a known one or none is kept", () => {
    expect(reconcilePayeeFilter(view({ payee: "gone", page: 3 }), payees).payee).toBe("");
    const known = view({ payee: "p1" });
    expect(reconcilePayeeFilter(known, payees)).toBe(known);
    const none = view({ payee: "none" });
    expect(reconcilePayeeFilter(none, payees)).toBe(none);
    const all = view({});
    expect(reconcilePayeeFilter(all, payees)).toBe(all);
  });
});

describe("typing in a filter", () => {
  const rows = payeeOptions(view({}), payees, texts);
  test("drops the head rows, ignores case and accents, rows starting with the query first", () => {
    expect(filterFacet(rows, "CAFE").rows.map((r) => r.label)).toEqual(["Café du coin", "Le café bleu"]);
  });
  test("a query with no match is empty", () => {
    expect(filterFacet(rows, "zzz")).toEqual({ rows: [], more: 0 });
  });
  test("without a query every row is there, head rows included", () => {
    expect(filterFacet(rows, " ").rows).toHaveLength(5);
  });
  test("a long list shows the first 50 and counts the rest", () => {
    const many: FacetOption[] = Array.from({ length: 80 }, (_, i) => ({ key: `k${i}`, kind: "value", label: `Name ${i}`, search: `Name ${i}`, checked: false, value: `k${i}` }));
    expect(filterFacet(many, "").rows).toHaveLength(FACET_MAX);
    expect(filterFacet(many, "").more).toBe(30);
    expect(filterFacet(many, "name").more).toBe(30);
  });
});

describe("category filter rows", () => {
  test("the none row carries the count of operations without category when it is known", () => {
    expect(categoryOptions(view({}), tree, texts, false)[1].count).toBeUndefined();
    expect(categoryOptions(view({}), tree, texts, false, 4)[1].count).toBe(4);
  });
  test("only the chosen category unfolds", () => {
    const rows = categoryOptions(view({ category: "cA" }), tree, texts, false);
    expect(rows.map((r) => r.label)).toEqual(["Tous", "Sans", "Santé", "Pharmacie", "Ostéo", "Maison"]);
    expect(rows.filter((r) => r.indent).map((r) => r.label)).toEqual(["Pharmacie", "Ostéo"]);
    expect(rows.find((r) => r.checked)?.label).toBe("Santé");
  });
  test("a subcategory is the chosen row, not its category", () => {
    const rows = categoryOptions(view({ category: "cA", subcategory: "sA2" }), tree, texts, false);
    expect(rows.filter((r) => r.checked).map((r) => r.label)).toEqual(["Ostéo"]);
    expect(rows.find((r) => r.checked)?.value).toEqual({ category: "cA", subcategory: "sA2" });
  });
  test("while typing every subcategory is searchable as `Category › Subcategory`", () => {
    const rows = filterFacet(categoryOptions(view({}), tree, texts, true), "sante");
    expect(rows.rows.map((r) => r.label)).toEqual(["Santé", "Santé › Pharmacie", "Santé › Ostéo", "Maison › Santé du jardin"]);
    expect(filterFacet(categoryOptions(view({}), tree, texts, true), "osteo").rows.map((r) => r.label)).toEqual(["Santé › Ostéo"]);
  });
  test("the token reads `Category › Subcategory`, with its dot; none has the dashed dot", () => {
    expect(categoryToken(view({ category: "cA", subcategory: "sA1" }), tree, "Sans")).toEqual({ label: "Santé › Pharmacie", parts: ["Santé", "Pharmacie"], swatch: "blue" });
    expect(categoryToken(view({ category: "cB" }), tree, "Sans")).toEqual({ label: "Maison", parts: undefined, swatch: "teal" });
    expect(categoryToken(view({ category: "none" }), tree, "Sans")).toEqual({ label: "Sans", none: true });
    expect(categoryToken(view({}), tree, "Sans")).toBeNull();
  });
});
