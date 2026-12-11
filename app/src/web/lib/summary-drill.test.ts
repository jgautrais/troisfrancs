import { expect, test } from "bun:test";
import { drillHref } from "./summary-drill";
import { defaultOperationsTo, parseView } from "./account-view";

const ws = "w1";
const query = (href: string) => Object.fromEntries(new URL(href, "http://x").searchParams);
const path = (href: string) => new URL(href, "http://x").pathname;

test("a cell: that month, that category, that direction, that currency", () => {
  const href = drillHref(ws, { currency: "EUR", month: "2026-02", categoryId: "c1", direction: "out" });
  expect(path(href)).toBe("/w/w1/operations");
  expect(query(href)).toEqual({ from: "2026-02-01", to: "2026-02-28", category: "c1", direction: "out", currency: "EUR" });
});

test("a subcategory cell adds the subcategory", () => {
  const q = query(drillHref(ws, { currency: "EUR", month: "2024-02", categoryId: "c1", subcategoryId: "s1", direction: "in" }));
  expect(q).toEqual({ from: "2024-02-01", to: "2024-02-29", category: "c1", subcategory: "s1", direction: "in", currency: "EUR" });
});

test("a month header: the month, every category, either one direction or both", () => {
  expect(query(drillHref(ws, { currency: "USD", month: "2026-12", direction: "in" }))).toEqual({ from: "2026-12-01", to: "2026-12-31", direction: "in", currency: "USD" });
  expect(query(drillHref(ws, { currency: "USD", month: "2026-12" }))).toEqual({ from: "2026-12-01", to: "2026-12-31", currency: "USD" });
});

test("a row name: the category over the whole period, both directions", () => {
  const q = query(drillHref(ws, { currency: "EUR", from: "2025-07-01", to: "2026-06-30", categoryId: "c1" }));
  expect(q).toEqual({ from: "2025-07-01", to: "2026-06-30", category: "c1", currency: "EUR" });
});

test("a section total: the direction over the whole period", () => {
  expect(query(drillHref(ws, { currency: "EUR", from: "2026-01-01", to: "2026-12-31", direction: "out" }))).toEqual({ from: "2026-01-01", to: "2026-12-31", direction: "out", currency: "EUR" });
});

test("no category and no subcategory", () => {
  expect(query(drillHref(ws, { currency: "EUR", month: "2026-03", categoryId: null, direction: "out" })).category).toBe("none");
  const q = query(drillHref(ws, { currency: "EUR", month: "2026-03", categoryId: "c1", subcategoryId: null, direction: "out" }));
  expect(q).toMatchObject({ category: "c1", subcategory: "none" });
});

test("every address is read back by the Operations page as the same filters", () => {
  const view = parseView(drillHref(ws, { currency: "EUR", month: "2026-03", categoryId: "c1", subcategoryId: null, direction: "out" }).split("?")[1].replace(/^/, "?"), { portfolio: true });
  expect(view).toMatchObject({ from: "2026-03-01", to: "2026-03-31", category: "c1", subcategory: "none", direction: "out", currency: "EUR" });
});

test("the accounts of the Summary go to the Operations page, and come back as the same view", () => {
  const href = drillHref(ws, { currency: "EUR", month: "2026-02", categoryId: "c1", direction: "out", accounts: ["a1", "b2"] });
  expect(new URL(href, "http://x").searchParams.getAll("account")).toEqual(["a1", "b2"]);
  const view = parseView(new URL(href, "http://x").search, { portfolio: true });
  expect(view).toMatchObject({ accounts: ["a1", "b2"], currency: "EUR", category: "c1", direction: "out", from: "2026-02-01", to: "2026-02-28" });
  // No selection: no parameter.
  expect(new URL(drillHref(ws, { currency: "EUR", month: "2026-02", accounts: [] }), "http://x").searchParams.has("account")).toBe(false);
});

const viewOf = (href: string) => parseView(new URL(href, "http://x").search, { portfolio: true });

test("a Transfers cell: transfers only, the selected accounts and the month, no category, no direction", () => {
  const href = drillHref(ws, { currency: "EUR", month: "2026-02", accounts: ["a1", "a2"], type: "transfer" });
  const params = new URL(href, "http://x").searchParams;
  expect(params.get("type")).toBe("transfer");
  expect(params.getAll("account")).toEqual(["a1", "a2"]);
  expect(viewOf(href)).toMatchObject({ type: "transfer", accounts: ["a1", "a2"], from: "2026-02-01", to: "2026-02-28", category: "", direction: "all", currency: "EUR" });
});

test("a Transfers row or section total: the whole period; without the type, no type parameter", () => {
  expect(viewOf(drillHref(ws, { currency: "EUR", from: "2026-01-01", to: "2026-12-31", accounts: ["a1"], type: "transfer" }))).toMatchObject({ type: "transfer", accounts: ["a1"], from: "2026-01-01", to: "2026-12-31" });
  expect(new URL(drillHref(ws, { currency: "EUR", month: "2026-02" }), "http://x").searchParams.has("type")).toBe(false);
});

test("a cell never filters on estimated: the page lists everything the figure adds up", () => {
  expect(query(drillHref(ws, { currency: "EUR", month: "2026-02", categoryId: "c1", direction: "out" })).est).toBeUndefined();
  expect(query(drillHref(ws, { currency: "EUR", month: "2026-02", accounts: ["a1"], type: "transfer" })).est).toBeUndefined();
});

test("the dates of a cell are always in the address, so the default upper date of the page never replaces them", () => {
  // A cell of 2027, whatever today is: the page opened from it shows 2027, and the same address read with a default keeps it.
  const href = drillHref(ws, { currency: "EUR", month: "2027-05", categoryId: "c1" });
  expect(query(href)).toMatchObject({ from: "2027-05-01", to: "2027-05-31" });
  expect(parseView(new URL(href, "http://x").search, { portfolio: true, defaultTo: defaultOperationsTo("2026-12-10") })).toMatchObject({ from: "2027-05-01", to: "2027-05-31" });
  // A period with no end writes `to=` (all dates, on purpose), not nothing.
  const open = drillHref(ws, { currency: "EUR", from: "2027-01-01" });
  expect(new URL(open, "http://x").searchParams.get("to")).toBe("");
  expect(parseView(new URL(open, "http://x").search, { portfolio: true, defaultTo: "2027-01-31" })).toMatchObject({ from: "2027-01-01", to: "" });
});
