import { expect, test } from "bun:test";
import { buildFlowModel } from "./flow-model";
import { dataTables, summaryFacts } from "./flow-drill-data";
import { monthsOfYear, type SummaryApiRow } from "./summary-table";

const labels = { noCategory: "Sans catégorie", noSubcategory: "Sans sous-catégorie", others: "Autres", available: "Disponible", drawn: "Puisé", saved: "Épargné", transferIn: (n: string) => `← ${n}`, transferOut: (n: string) => `→ ${n}` };
const cat = (id: string, name: string, subs: string[] = []) => ({ id, name, swatch: "blue", operationCount: 0, subcategories: subs.map((s) => ({ id: `${id}-${s}`, categoryId: id, name: s, operationCount: 0 })) });
const row = (c: string, s: string | null, d: "in" | "out", total: number): SummaryApiRow => ({ month: "2026-03", categoryId: c, subcategoryId: s, direction: d, total, estimated: 0 });
const build = (rows: SummaryApiRow[]) =>
  buildFlowModel({ workspaceId: "w", rows, transfers: [], tree: [cat("p", "Salaire"), cat("a", "Logement"), cat("b", "Santé", ["X", "Y", "Z", "W"])], accounts: [], months: monthsOfYear(2026), currency: "EUR", labels });

test("the facts: total, expenses, gap and the largest expense Category", () => {
  const m = build([row("p", null, "in", 1000), row("a", null, "out", 600), row("b", null, "out", 100)]);
  expect(summaryFacts(m)).toEqual({ total: 1000, expenses: 700, gap: { kind: "saved", amount: 300 }, top: { name: "Logement", shareBp: 6000 } });
});

test("a negative balance is a draw on savings", () => {
  const m = build([row("p", null, "in", 100), row("a", null, "out", 150)]);
  expect(summaryFacts(m)!.gap).toEqual({ kind: "drawn", amount: 50 });
  expect(summaryFacts(m)!.total).toBe(150);
});

test("an empty period has no facts", () => {
  expect(summaryFacts(build([]))).toBeNull();
});

test("the tables keep every Subcategory, folded into Autres or not", () => {
  const m = build([row("p", null, "in", 1000), row("b", "b-X", "out", 500), row("b", "b-Y", "out", 450), row("b", "b-Z", "out", 20), row("b", "b-W", "out", 20)]);
  expect(m.nodes.some((n) => n.variant === "others")).toBe(true);
  const t = dataTables(m);
  expect(t.nodes.map((n) => n.name)).toContain("Z");
  expect(t.nodes.find((n) => n.name === "Disponible")!.type).toBe("available");
  expect(t.nodes.find((n) => n.name === "Épargné")!.type).toBe("gap");
  expect(t.links).toContainEqual({ from: "Santé", to: "Z", amount: 20 });
});
