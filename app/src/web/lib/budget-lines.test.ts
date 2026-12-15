import { expect, test } from "bun:test";
import { budgetLineAmount, budgetLineName, mergeItems, type BudgetLine } from "./budget-lines";
import type { OperationRow } from "./operations-api";

const row = (id: string, date: string) => ({ id, date, currency: "EUR" }) as OperationRow;
const line = (id: string, date: string, at: number) => ({ id, date, currency: "EUR", at }) as BudgetLine;

test("the lines go where the API put them, among the rows of the page", () => {
  const rows = [row("a", "2026-12-31"), row("b", "2026-12-30")];
  const items = mergeItems(rows, [line("l1", "2026-12-31", 0), line("l2", "2026-12-30", 1), line("l3", "2026-11-30", 2)]);
  expect(items.map((i) => i.id)).toEqual(["l1", "a", "l2", "b", "l3"]);
  expect(items[0].line?.id).toBe("l1");
  expect(items[1].row?.id).toBe("a");
});

test("a page of lines alone, and a page without any line", () => {
  expect(mergeItems([], [line("l1", "2026-12-31", 0), line("l2", "2027-01-31", 0)]).map((i) => i.id)).toEqual(["l1", "l2"]);
  expect(mergeItems([row("a", "2026-12-31")], []).map((i) => i.id)).toEqual(["a"]);
});

test("name and amount", () => {
  expect(budgetLineName({ categoryName: "Food", subcategoryName: "Bread" })).toBe("Bread");
  expect(budgetLineName({ categoryName: "Food", subcategoryName: null })).toBe("Food");
  expect(budgetLineAmount({ remainder: 12000 })).toBe(-12000);
  expect(Object.is(budgetLineAmount({ remainder: 0 }), 0)).toBe(true);
});
