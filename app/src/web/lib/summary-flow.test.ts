import { expect, test } from "bun:test";
import { flowHasNothing, flowInputOf, FLOW_DESKTOP_QUERY } from "./summary-flow";
import { monthsOfYear, type SummaryApiRow } from "./summary-table";

const months = monthsOfYear(2026);
const tree = [{ id: "pay", name: "Salary", swatch: "teal", operationCount: 0, subcategories: [] }];
const row = (month: string, direction: "in" | "out", total: number): SummaryApiRow => ({ month, categoryId: "pay", subcategoryId: null, direction, total, estimated: 0 });
const data = { rows: [row("2026-03", "in", 1000)], transfers: [], tree, accounts: [] };

test("the chart has nothing to show without an operation in the period, or in the month chosen", () => {
  expect(flowHasNothing(flowInputOf("w1", data, { months, month: null, currency: "EUR", selected: [] }))).toBe(false);
  expect(flowHasNothing(flowInputOf("w1", data, { months, month: "2026-03", currency: "EUR", selected: [] }))).toBe(false);
  expect(flowHasNothing(flowInputOf("w1", data, { months, month: "2026-04", currency: "EUR", selected: [] }))).toBe(true);
  expect(flowHasNothing(flowInputOf("w1", { ...data, rows: [] }, { months, month: null, currency: "EUR", selected: [] }))).toBe(true);
});

test("the desktop form starts at 760px, the drill-down below", () => {
  expect(FLOW_DESKTOP_QUERY).toBe("(min-width: 760px)");
});
