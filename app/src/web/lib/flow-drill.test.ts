import { expect, test } from "bun:test";
import { buildFlowModel, type FlowInput, type FlowModel } from "./flow-model";
import { back, drillView, formatShare, formatWhole, initialDrill, sheetContent, sourcesBar, tapRow, toggleOthers, toggleSide } from "./flow-drill";
import { monthsOfYear, type SummaryApiRow, type SummaryTransferRow } from "./summary-table";
import type { CategoryNode } from "./category-manage";

const months = monthsOfYear(2026);
const cat = (id: string, name: string, subs: string[] = []): CategoryNode => ({
  id,
  name,
  swatch: "blue",
  operationCount: 0,
  subcategories: subs.map((s) => ({ id: `${id}-${s}`, categoryId: id, name: s, operationCount: 0 })),
});
const tree = [cat("pay", "Salaire"), cat("c1", "Santé", ["Dentiste", "Pharmacie", "Kine", "Optique"]), cat("c2", "Maison"), cat("c3", "Loisirs", ["Sport"])];
const row = (categoryId: string | null, subcategoryId: string | null, direction: "in" | "out", total: number, extra: Partial<SummaryApiRow> = {}): SummaryApiRow => ({
  month: "2026-03",
  categoryId,
  subcategoryId,
  direction,
  total,
  estimated: 0,
  ...extra,
});
const accounts = [{ id: "a1", name: "Livret A" }];
const labels = {
  noCategory: "Sans catégorie",
  noSubcategory: "Sans sous-catégorie",
  others: "Autres",
  available: "Disponible",
  drawn: "Puisé dans l'épargne",
  saved: "Épargné",
  transferIn: (n: string) => `← ${n}`,
  transferOut: (n: string) => `→ ${n}`,
};
// Income 100 000 (Salaire) + 5 000 uncategorised; expenses: Santé 60 000 (Dentiste 30 000, Pharmacie 28 000, Kine 1 000, Optique 1 000),
// Maison 20 000, Loisirs 10 000 (Sport 8 000), transfer out 3 000: saved 12 000.
const rows = [
  row("pay", null, "in", 100_000),
  row(null, null, "in", 5_000),
  row("c1", "c1-Dentiste", "out", 30_000),
  row("c1", "c1-Pharmacie", "out", 28_000),
  row("c1", "c1-Kine", "out", 1_000),
  row("c1", "c1-Optique", "out", 1_000),
  row("c2", null, "out", 20_000, { remainder: 4_000, planned: 4_000 }),
  row("c3", "c3-Sport", "out", 8_000),
  row("c3", null, "out", 2_000),
];
const transfers: SummaryTransferRow[] = [{ month: "2026-03", accountId: "a1", total: -3_000, estimated: 0 }];
const input: Omit<FlowInput, "openOthers"> = { workspaceId: "w1", rows, transfers, tree, accounts, months, currency: "EUR", labels };
const build = (open?: ReadonlySet<string>): FlowModel => buildFlowModel({ ...input, openOthers: open });
const model = build();

test("level 1 of Expenses: Available and its outputs in display order, with the share of the total", () => {
  const v = drillView(model, initialDrill());
  expect(v.level).toBe(1);
  expect(v.left?.id).toBe("available");
  expect(v.reversed).toBe(false);
  expect(v.rows.map((r) => r.node.name)).toEqual(["Santé", "Maison", "Loisirs", "→ Livret A", "Épargné"]);
  expect(v.rows[0]!.shareBp).toBe(5714); // 60 000 / 105 000
  expect(v.rows.map((r) => r.drills)).toEqual([true, false, true, false, false]);
});

test("the Income side lists the sources, the gap last, ribbons drawn from Available", () => {
  const v = drillView(model, toggleSide(initialDrill(), "in"));
  expect(v.level).toBe(1);
  expect(v.rows.map((r) => r.node.name)).toEqual(["Salaire", "Sans catégorie"]);
  expect(v.rows.every((r) => !r.drills)).toBe(true);
  expect(v.reversed).toBe(true);
});

test("a tap on a Category with Subcategories opens level 2, rows labelled with the share of the total", () => {
  const santé = model.nodes.find((n) => n.id === "out:c1")!;
  const tap = tapRow(model, initialDrill(), santé);
  expect(tap.kind).toBe("drill");
  if (tap.kind !== "drill") return;
  const v = drillView(model, tap.state);
  expect(v.level).toBe(2);
  expect(v.left?.id).toBe("out:c1");
  expect(v.rows.map((r) => r.node.name)).toEqual(["Dentiste", "Pharmacie", "Autres"]);
  expect(v.rows.map((r) => r.shareBp)).toEqual([2857, 2667, 190]);
  expect(v.crumb).toBe("Santé");
});

test("back returns to level 1 on the same side", () => {
  const state = { ...toggleSide(initialDrill(), "out"), category: "out:c1" };
  expect(back(state).category).toBeNull();
  expect(back(state).side).toBe("out");
});

test("a Category without Subcategory opens its sheet directly", () => {
  const maison = model.nodes.find((n) => n.id === "out:c2")!;
  expect(tapRow(model, initialDrill(), maison)).toEqual({ kind: "sheet", node: maison });
});

test("a terminal row opens its sheet; so does a Subcategory", () => {
  const saved = model.nodes.find((n) => n.id === "saved")!;
  expect(tapRow(model, initialDrill(), saved).kind).toBe("sheet");
  const dentiste = model.nodes.find((n) => n.id === "sub:c1:c1-Dentiste")!;
  expect(tapRow(model, { ...initialDrill(), category: "out:c1" }, dentiste).kind).toBe("sheet");
});

test("the sheet of a Subcategory: amount, both shares, planned part, address", () => {
  const sport = model.nodes.find((n) => n.id === "sub:c3:c3-Sport")!;
  const s = sheetContent(sport);
  expect(s).toMatchObject({ name: "Sport", amount: 8_000, shareBp: 762, categoryShareBp: 8000, planned: 0 });
  expect(s.href).toBe(sport.href!);
  expect(s.href).toContain("/w/w1/");
});

test("the sheet of a Category shows its planned part", () => {
  const maison = model.nodes.find((n) => n.id === "out:c2")!;
  expect(sheetContent(maison)).toMatchObject({ amount: 20_000, planned: 4_000, categoryShareBp: null });
});

test("no address for Available nor for the gap, which carry a caption", () => {
  expect(sheetContent(model.nodes.find((n) => n.id === "available")!).href).toBeNull();
  const saved = sheetContent(model.nodes.find((n) => n.id === "saved")!);
  expect(saved.href).toBeNull();
  expect(saved.caption).toBe("saved");
});

test("Autres: its sheet lists its members and can unfold; the open state folds back", () => {
  const others = model.nodes.find((n) => n.id === "others:c1")!;
  const s = sheetContent(others);
  expect(s.canUnfold).toBe(true);
  expect(s.members.map((m) => m.name)).toEqual(["Kine", "Optique"]);
  expect(s.href).toBeNull();

  const open = toggleOthers({ ...initialDrill(), category: "out:c1" }, "c1");
  expect(open.others.has("c1")).toBe(true);
  const v = drillView(build(open.others), open);
  expect(v.rows.map((r) => r.node.name)).toEqual(["Dentiste", "Pharmacie", "Kine", "Optique"]);
  expect(v.canFold).toBe(true);
  const closed = toggleOthers(open, "c1");
  expect(closed.others.has("c1")).toBe(false);
  expect(drillView(build(closed.others), closed).canFold).toBe(false);
});

test("the sources bar: one segment per income node, in order, sized by amount", () => {
  const bar = sourcesBar(model);
  expect(bar.map((s) => [s.node.name, s.amount])).toEqual([["Salaire", 100_000], ["Sans catégorie", 5_000]]);
});

test("the share: one decimal under 10 %, none from 10 %, never 0 for a non-zero amount", () => {
  expect(formatShare(5714, "fr")).toBe("57\u202f%");
  expect(formatShare(333, "fr")).toBe("3,3\u202f%");
  expect(formatShare(333, "en")).toBe("3.3%");
  expect(formatShare(4, "en")).toBe("<0.1%");
  expect(formatShare(4, "fr")).toBe("<0,1\u202f%");
  expect(formatShare(0, "en")).toBe("0%");
});

test("an open Category that is gone returns to level 1", () => {
  expect(drillView(model, { ...initialDrill(), category: "out:nope" }).level).toBe(1);
});

test("an empty model has no rows", () => {
  const v = drillView(buildFlowModel({ ...input, rows: [], transfers: [] }), initialDrill());
  expect(v.rows).toEqual([]);
});

test("labels show whole units", () => {
  expect(formatWhole(123_456, "en", "EUR")).toBe("€1,235");
  expect(formatWhole(100, "en", "JPY")).toBe("¥100");
});
