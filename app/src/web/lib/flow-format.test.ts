import { expect, test } from "bun:test";
import { buildFlowModel } from "./flow-model";
import { amountText, flowFacts, nodeTypeKey, percentText } from "./flow-format";
import { monthsOfYear, type SummaryApiRow } from "./summary-table";

test("percentages: one decimal under 10 %, none from 10, never 0 for a non-zero share", () => {
  expect(percentText(5714, "fr")).toBe("57\u202f%");
  expect(percentText(340, "fr")).toBe("3,4\u202f%");
  expect(percentText(3200, "fr")).toBe("32\u202f%");
  expect(percentText(1000, "fr")).toBe("10\u202f%");
  expect(percentText(0, "fr")).toBe("0\u202f%");
  expect(percentText(333, "en")).toBe("3.3%");
  expect(percentText(4, "en")).toBe("<0.1%");
  expect(percentText(4, "fr")).toBe("<0,1\u202f%");
  expect(percentText(0, "en")).toBe("0%");
});

test("amounts: whole units, the grouping of the locale, the symbol of the currency", () => {
  expect(amountText(1881000, "fr", "EUR")).toBe("18\u202f810\u00a0€");
  expect(amountText(1881000, "en", "EUR")).toBe("€18,810");
  expect(amountText(150000, "fr", "EUR")).toBe("1\u202f500\u00a0€");
  expect(amountText(123_456, "en", "EUR")).toBe("€1,235");
  expect(amountText(100, "en", "JPY")).toBe("¥100");
});

const labels = { noCategory: "Sans catégorie", noSubcategory: "Sans sous-catégorie", others: "Autres", available: "Disponible", drawn: "Puisé", saved: "Épargné", transferIn: (n: string) => `← ${n}`, transferOut: (n: string) => `→ ${n}` };
const cat = (id: string, name: string) => ({ id, name, swatch: "blue", operationCount: 0, subcategories: [] });
const row = (c: string, d: "in" | "out", total: number): SummaryApiRow => ({ month: "2026-03", categoryId: c, subcategoryId: null, direction: d, total, estimated: 0 });
const build = (rows: SummaryApiRow[], transfers: { month: string; accountId: string; total: number; estimated: number }[] = []) =>
  buildFlowModel({ workspaceId: "w", rows, transfers, tree: [cat("p", "Salaire"), cat("q", "Primes"), cat("a", "Logement"), cat("b", "Santé")], accounts: [{ id: "x", name: "Livret" }], months: monthsOfYear(2026), currency: "EUR", labels });

test("the facts: total, income, expenses, gap and the largest Category of each side", () => {
  const m = build([row("p", "in", 800), row("q", "in", 200), row("a", "out", 600), row("b", "out", 100)]);
  expect(flowFacts(m)).toEqual({
    total: 1000,
    income: 1000,
    expenses: 700,
    gap: { kind: "saved", amount: 300 },
    topExpense: { name: "Logement", shareBp: 6000 },
    topIncome: { name: "Salaire", shareBp: 8000 },
  });
});

test("a negative balance is a draw on savings; Transfers are neither income nor expenses", () => {
  const m = build([row("p", "in", 100), row("a", "out", 150)], [{ month: "2026-03", accountId: "x", total: -30, estimated: 0 }]);
  const f = flowFacts(m)!;
  expect(f.gap).toEqual({ kind: "drawn", amount: 80 });
  expect(f.expenses).toBe(150);
  expect(f.income).toBe(100);
});

test("an empty period has no facts", () => {
  expect(flowFacts(build([]))).toBeNull();
});

test("a type per kind of node, the draw on savings included", () => {
  const m = build([row("p", "in", 100), row("a", "out", 150)]);
  expect(m.nodes.map((n) => nodeTypeKey(n))).toEqual(["income", "gap", "available", "expense"]);
});
