import { expect, test } from "bun:test";
import { operationsFilterHref } from "./operations-link";
import { parseView } from "./account-view";

const query = (href: string) => Object.fromEntries(new URL(href, "http://x").searchParams);
const view = (href: string) => parseView(new URL(href, "http://x").search, { portfolio: true, defaultTo: "2027-01-31" });

test("a category: its operations, whatever their date (an empty `to`, not the default upper date)", () => {
  const href = operationsFilterHref("w1", { category: "c1" });
  expect(new URL(href, "http://x").pathname).toBe("/w/w1/operations");
  expect(query(href)).toEqual({ to: "", category: "c1" });
  expect(view(href)).toMatchObject({ category: "c1", subcategory: "", to: "", from: "" });
});

test("a subcategory: its category and itself", () => {
  expect(query(operationsFilterHref("w1", { category: "c1", subcategory: "s1" }))).toEqual({ to: "", category: "c1", subcategory: "s1" });
});

test("no category: the operations without one", () => {
  expect(view(operationsFilterHref("w1", { category: "none" }))).toMatchObject({ category: "none", to: "" });
});

test("a payee", () => {
  expect(view(operationsFilterHref("w1", { payee: "p1" }))).toMatchObject({ payee: "p1", to: "", category: "" });
});

test("a subcategory without its category is dropped", () => {
  expect(query(operationsFilterHref("w1", { subcategory: "s1" }))).toEqual({ to: "" });
});

test("not cleared, oldest first: the sort and the filter are in the address, no upper date", () => {
  const href = operationsFilterHref("w1", { cleared: "no", sort: "date", dir: "asc" });
  expect(query(href)).toEqual({ to: "", cleared: "no", dir: "asc" });
  expect(view(href)).toMatchObject({ cleared: "no", sort: "date", dir: "asc", to: "", from: "" });
});

test("cleared, newest first", () => {
  const href = operationsFilterHref("w1", { cleared: "yes", sort: "date", dir: "desc" });
  expect(query(href)).toEqual({ to: "", cleared: "yes" });
  expect(view(href)).toMatchObject({ cleared: "yes", sort: "date", dir: "desc", to: "" });
});
