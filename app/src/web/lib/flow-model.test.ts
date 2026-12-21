import { expect, test } from "bun:test";
import { buildFlowModel, flowHeight, layoutFlow, type FlowInput, type FlowModel } from "./flow-model";
import { drillHref } from "./summary-drill";
import { buildSummary, monthsOfYear, type SummaryApiRow, type SummaryTransferRow } from "./summary-table";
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
const row = (month: number, categoryId: string | null, subcategoryId: string | null, direction: "in" | "out", total: number, extra: Partial<SummaryApiRow> = {}): SummaryApiRow => ({
  month: `2026-${String(month).padStart(2, "0")}`,
  categoryId,
  subcategoryId,
  direction,
  total,
  estimated: 0,
  ...extra,
});
const transfer = (month: number, accountId: string, total: number): SummaryTransferRow => ({ month: `2026-${String(month).padStart(2, "0")}`, accountId, total, estimated: 0 });
const accounts = [
  { id: "a1", name: "Livret A" },
  { id: "a2", name: "PEL" },
];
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
const model = (rows: SummaryApiRow[], over: Partial<FlowInput> = {}, transfers: SummaryTransferRow[] = []): FlowModel =>
  buildFlowModel({ workspaceId: "w1", rows, transfers, tree, accounts, months, currency: "EUR", labels, ...over });
const link = (m: FlowModel, source: string, target: string) => m.links.find((l) => l.source === source && l.target === target);
const node = (m: FlowModel, id: string) => m.nodes.find((n) => n.id === id);
const ids = (m: FlowModel, column: number) => m.nodes.filter((n) => n.column === column).map((n) => n.id);

/** Inflows of "Available" equal its outflows, and every node holds what its ribbons carry. */
function expectBalanced(m: FlowModel) {
  const into = m.links.filter((l) => l.target === "available").reduce((a, l) => a + l.amount, 0);
  const out = m.links.filter((l) => l.source === "available").reduce((a, l) => a + l.amount, 0);
  expect(into).toBe(out);
  expect(into).toBe(m.total);
  for (const n of m.nodes) expect(n.planned).toBeLessThanOrEqual(n.amount);
  for (const n of m.nodes.filter((n) => n.column === 3)) expect(link(m, `out:${n.categoryId}`, n.id)!.amount).toBe(n.amount);
  // A ribbon never carries more than its node holds: the subcategories add up to the category, less what rests on the whole category.
  for (const c of m.nodes.filter((n) => n.kind === "expense")) {
    const subs = m.links.filter((l) => l.source === c.id);
    if (subs.length) expect(subs.reduce((a, l) => a + l.amount, 0)).toBeLessThanOrEqual(c.amount);
  }
}

test("an empty period is an empty model", () => {
  const m = model([]);
  expect(m.empty).toBe(true);
  expect(m.nodes).toEqual([]);
  expect(m.links).toEqual([]);
});

test("income and expenses: gap on the right is Saved, ribbons are table totals", () => {
  const m = model([row(1, "pay", null, "in", 300000), row(2, "pay", null, "in", 300000), row(1, "c2", null, "out", 100000), row(3, "c2", null, "out", 50001)]);
  expect(ids(m, 0)).toEqual(["in:pay"]);
  expect(ids(m, 2)).toEqual(["out:c2", "saved"]);
  expect(link(m, "in:pay", "available")!.amount).toBe(600000);
  expect(link(m, "available", "out:c2")!.amount).toBe(150001);
  expect(node(m, "saved")!.amount).toBe(449999);
  expect(m.nodes.some((n) => n.kind === "drawn")).toBe(false);
  expectBalanced(m);
});

test("expenses only: everything comes from savings, last on the left", () => {
  const m = model([row(1, "c2", null, "out", 7000), row(1, "c1", "c1-Kine", "out", 3000)]);
  expect(ids(m, 0)).toEqual(["drawn"]);
  expect(node(m, "drawn")!.amount).toBe(10000);
  expect(m.nodes.some((n) => n.kind === "saved")).toBe(false);
  expectBalanced(m);
});

test("a category with both directions shows on both sides at its gross amount", () => {
  const m = model([row(1, "c1", null, "out", 9000), row(2, "c1", null, "in", 2500), row(1, "pay", null, "in", 10000)]);
  expect(node(m, "in:c1")!.amount).toBe(2500);
  expect(node(m, "out:c1")!.amount).toBe(9000);
  expect(ids(m, 0)).toEqual(["in:pay", "in:c1"].sort((a, b) => (a === "in:pay" ? -1 : 1)));
  expectBalanced(m);
});

test("without subcategory only appears for a category that mixes; none without any subcategory", () => {
  const mixed = model([row(1, "c1", "c1-Kine", "out", 6000), row(1, "c1", null, "out", 4000)]);
  expect(ids(mixed, 3)).toEqual(["sub:c1:c1-Kine", "sub:c1:none"]);
  expect(node(mixed, "sub:c1:none")).toMatchObject({ name: "Sans sous-catégorie", amount: 4000, subcategoryId: null, variant: "none" });
  const plain = model([row(1, "c1", null, "out", 4000)]);
  expect(ids(plain, 3)).toEqual([]);
  const onlySubs = model([row(1, "c1", "c1-Kine", "out", 4000)]);
  expect(ids(onlySubs, 3)).toEqual(["sub:c1:c1-Kine"]);
});

test("a Budget remainder on a whole category stops at the category: no 'without subcategory' made up", () => {
  const m = model([row(1, "c1", "c1-Kine", "out", 6000), row(1, "c1", null, "out", 500, { remainder: 500, planned: 500 })]);
  expect(node(m, "out:c1")).toMatchObject({ amount: 6500, planned: 500 });
  expect(ids(m, 3)).toEqual(["sub:c1:c1-Kine"]);
  expect(link(m, "out:c1", "sub:c1:c1-Kine")!.amount).toBe(6000);
  expectBalanced(m);
  // Only a remainder: no subcategory at all.
  expect(ids(model([row(1, "c1", null, "out", 500, { remainder: 500, planned: 500 })]), 3)).toEqual([]);
});

test("a category that really mixes keeps 'without subcategory' for its operations only, the remainder staying on the category", () => {
  const m = model([row(1, "c1", "c1-Kine", "out", 6000), row(1, "c1", null, "out", 4500, { remainder: 500, planned: 700 })]);
  expect(node(m, "out:c1")).toMatchObject({ amount: 10500, planned: 700 });
  expect(node(m, "sub:c1:none")).toMatchObject({ amount: 4000, planned: 200 });
  expectBalanced(m);
});

test("planned: future Operations and Occurrences of the cell count, the transfers and Available too", () => {
  const m = model(
    [row(1, "pay", null, "in", 30000, { planned: 10000 }), row(1, "c1", "c1-Kine", "out", 6000, { planned: 1500 }), row(2, "c2", null, "out", 2000, { planned: 2000 })],
    {},
    [{ ...transfer(1, "a1", -800), planned: -300 }, { ...transfer(1, "a2", 900), planned: 900 }],
  );
  expect(node(m, "in:pay")!.planned).toBe(10000);
  expect(node(m, "sub:c1:c1-Kine")!.planned).toBe(1500);
  expect(node(m, "out:c2")!.planned).toBe(2000);
  expect(node(m, "transfer-out:a1")).toMatchObject({ amount: 800, planned: 300 });
  expect(node(m, "transfer-in:a2")).toMatchObject({ amount: 900, planned: 900 });
  expect(node(m, "available")!.planned).toBe(10900);
  expect(link(m, "available", "transfer-out:a1")!.planned).toBe(300);
});

test("without category is last on its side, before the gap nodes and after transfers", () => {
  const m = model(
    [row(1, null, null, "in", 5000), row(1, "pay", null, "in", 100000), row(1, null, null, "out", 2000), row(1, "c2", null, "out", 3000), row(1, "c3", null, "out", 1000)],
    {},
    [transfer(1, "a1", 4000), transfer(1, "a2", -6000)],
  );
  expect(ids(m, 0)).toEqual(["in:pay", "transfer-in:a1", "in:none"]);
  expect(ids(m, 2)).toEqual(["out:c2", "out:c3", "transfer-out:a2", "out:none", "saved"]);
  expect(node(m, "out:none")).toMatchObject({ name: "Sans catégorie", categoryId: null, swatch: null });
  expect(node(m, "transfer-in:a1")!.name).toBe("← Livret A");
  expect(node(m, "transfer-out:a2")!.name).toBe("→ PEL");
  expectBalanced(m);
});

test("no transfer node without transfers; a negative gap with transfers is drawn from savings", () => {
  const m = model([row(1, "c2", null, "out", 9000), row(1, "pay", null, "in", 1000)], {}, [transfer(1, "a1", 2000)]);
  expect(ids(m, 0)).toEqual(["in:pay", "transfer-in:a1", "drawn"]);
  expect(node(m, "drawn")!.amount).toBe(6000);
  expectBalanced(m);
  expect(model([row(1, "c2", null, "out", 9000)]).nodes.some((n) => n.kind.startsWith("transfer"))).toBe(false);
});

const small = [row(1, "c1", "c1-Dentiste", "out", 9000), row(1, "c1", "c1-Pharmacie", "out", 400), row(1, "c1", "c1-Kine", "out", 300), row(1, "c1", "c1-Optique", "out", 300)];

test("Autres groups subcategories under 5% when at least two; the full model keeps them", () => {
  const m = model(small);
  // 400 / 10000 = 4 %, 300 = 3 %: all three small ones are grouped.
  expect(ids(m, 3)).toEqual(["sub:c1:c1-Dentiste", "others:c1"]);
  const others = node(m, "others:c1")!;
  expect(others).toMatchObject({ name: "Autres", amount: 1000, variant: "others", href: null });
  expect(others.members.map((x) => x.name)).toEqual(["Pharmacie", "Kine", "Optique"]);
  expectBalanced(m);
  expect(m.full.nodes.filter((n) => n.column === 3).map((n) => n.id)).toEqual(["sub:c1:c1-Dentiste", "sub:c1:c1-Pharmacie", "sub:c1:c1-Kine", "sub:c1:c1-Optique"]);
});

test("exactly 5% is not under the threshold; a single small one stays itself; categories are never grouped", () => {
  const five = model([row(1, "c1", "c1-Dentiste", "out", 9000), row(1, "c1", "c1-Kine", "out", 500), row(1, "c1", "c1-Optique", "out", 500)]);
  expect(ids(five, 3)).toEqual(["sub:c1:c1-Dentiste", "sub:c1:c1-Kine", "sub:c1:c1-Optique"]);
  const one = model([row(1, "c1", "c1-Dentiste", "out", 9900), row(1, "c1", "c1-Kine", "out", 100)]);
  expect(ids(one, 3)).toEqual(["sub:c1:c1-Dentiste", "sub:c1:c1-Kine"]);
  const cats = model([row(1, "c2", null, "out", 100000), row(1, "c3", null, "out", 1), row(1, "pay", null, "in", 100001)]);
  expect(ids(cats, 2)).toEqual(["out:c2", "out:c3"]);
});

test("opening Autres puts the children back in display order; 'without subcategory' stays last", () => {
  const m = model([...small, row(1, "c1", null, "out", 1)], { openOthers: new Set(["c1"]) });
  expect(ids(m, 3)).toEqual(["sub:c1:c1-Dentiste", "sub:c1:c1-Pharmacie", "sub:c1:c1-Kine", "sub:c1:c1-Optique", "sub:c1:none"]);
  const closed = model([...small, row(1, "c1", null, "out", 1)]);
  expect(ids(closed, 3)).toEqual(["sub:c1:c1-Dentiste", "sub:c1:none", "others:c1"]);
  expectBalanced(closed);
});

test("percentages and planned parts are exact", () => {
  const m = model([row(1, "pay", null, "in", 30000), row(1, "c1", "c1-Dentiste", "out", 1900, { remainder: 600, planned: 600 }), row(1, "c1", "c1-Kine", "out", 100), row(1, "c2", null, "out", 7000)]);
  expect(m.total).toBe(30000);
  expect(node(m, "out:c1")).toMatchObject({ amount: 2000, planned: 600, share: 667 });
  expect(node(m, "sub:c1:c1-Dentiste")).toMatchObject({ share: 633, categoryShare: 9500, planned: 600 });
  expect(node(m, "sub:c1:c1-Kine")!.categoryShare).toBe(500);
  expect(link(m, "out:c1", "sub:c1:c1-Dentiste")).toMatchObject({ planned: 600, categoryShare: 9500, share: 633 });
  expect(node(m, "available")).toMatchObject({ share: 10000 });
});

test("drill-down addresses are those of the table cells", () => {
  const m = model([row(1, "pay", null, "in", 30000), row(1, "c1", "c1-Kine", "out", 6000), row(1, "c1", null, "out", 4000), row(1, null, null, "out", 100), row(1, "c2", null, "out", 5)], { selectedAccounts: ["a1"] }, [transfer(1, "a2", -50)]);
  const whole = { from: "2026-01-01", to: "2026-12-31" };
  const d = (drill: object) => drillHref("w1", { currency: "EUR", accounts: ["a1"], ...whole, ...drill });
  expect(node(m, "out:c1")!.href).toBe(d({ categoryId: "c1", direction: "out" }));
  expect(node(m, "in:pay")!.href).toBe(d({ categoryId: "pay", direction: "in" }));
  expect(node(m, "sub:c1:c1-Kine")!.href).toBe(d({ categoryId: "c1", subcategoryId: "c1-Kine", direction: "out" }));
  expect(node(m, "sub:c1:none")!.href).toBe(d({ categoryId: "c1", subcategoryId: null, direction: "out" }));
  expect(node(m, "out:none")!.href).toBe(d({ categoryId: null, direction: "out" }));
  expect(node(m, "transfer-out:a2")!.href).toBe(d({ type: "transfer" }));
  expect(link(m, "out:c1", "sub:c1:c1-Kine")!.href).toBe(node(m, "sub:c1:c1-Kine")!.href);
  expect(link(m, "available", "out:c2")!.href).toBe(node(m, "out:c2")!.href);
  for (const id of ["available", "saved", "drawn"]) expect(node(m, id)?.href ?? null).toBeNull();
  expect(link(m, "available", "saved")?.href ?? null).toBeNull();
  const one = model([row(1, "c2", null, "out", 5)], { month: "2026-01" });
  expect(node(one, "out:c2")!.href).toBe(drillHref("w1", { currency: "EUR", month: "2026-01", categoryId: "c2", direction: "out" }));
});

test("one month keeps that month's rows only, and its figures are that table cell", () => {
  const rows = [row(1, "pay", null, "in", 1000), row(1, "c2", null, "out", 300), row(2, "pay", null, "in", 5000), row(2, "c2", null, "out", 4000)];
  const m = model(rows, { month: "2026-02" });
  expect(link(m, "available", "out:c2")!.amount).toBe(4000);
  expect(node(m, "saved")!.amount).toBe(1000);
  expect(model(rows, { month: "2026-07" }).empty).toBe(true);
});

/** Deterministic pseudo-random rows, so the invariants run on varied shapes. */
function dataset(seed: number) {
  let s = seed;
  const next = (n: number) => ((s = (s * 1103515245 + 12345) % 2147483648), s % n);
  const rows: SummaryApiRow[] = [];
  const keys: [string | null, string | null][] = [["pay", null], ["c1", null], ["c1", "c1-Dentiste"], ["c1", "c1-Pharmacie"], ["c1", "c1-Kine"], ["c2", null], ["c3", "c3-Sport"], [null, null]];
  for (let i = 0; i < 60; i++) {
    const [c, sub] = keys[next(keys.length)];
    const total = 1 + next(900000) + (next(2) ? 9007199254740 : 0);
    rows.push(row(1 + next(12), c, sub, next(3) === 0 ? "in" : "out", total, (() => {
      const remainder = next(4) === 0 ? 1 + next(total) : undefined;
      // Planned: the remainder, plus perhaps future operations; never more than the cell holds.
      const planned = Math.min(total, (remainder ?? 0) + (next(3) === 0 ? next(total) : 0));
      return { remainder, planned: planned || undefined };
    })()));
  }
  const transfers = Array.from({ length: 8 }, () => transfer(1 + next(12), next(2) ? "a1" : "a2", (next(2) ? 1 : -1) * (1 + next(500000))));
  return { rows, transfers };
}

test("invariants on varied data: inputs = outputs, and ribbons are the table's Total cells, for the period and each month", () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const { rows, transfers } = dataset(seed);
    for (const month of [null, "2026-03", "2026-11"]) {
      const m = model(rows, { month }, transfers);
      const ms = month ? [month] : months;
      const t = buildSummary(rows.filter((r) => ms.includes(r.month)), tree, ms, transfers.filter((x) => ms.includes(x.month)), accounts);
      if (m.empty) continue;
      expectBalanced(m);
      // Gap: one only, matching the Balance row.
      const gap = m.nodes.filter((n) => n.kind === "drawn" || n.kind === "saved");
      expect(gap.length).toBe(t.balance.total === 0 ? 0 : 1);
      if (gap.length) expect(gap[0].kind === "saved" ? gap[0].amount : -gap[0].amount).toBe(t.balance.total);
      const [inc, exp] = t.sections;
      for (const r of inc.rows) expect(link(m, `in:${r.kind === "none" ? "none" : r.id}`, "available")!.amount).toBe(r.total);
      for (const r of exp.rows) {
        expect(link(m, "available", `out:${r.kind === "none" ? "none" : r.id}`)!.amount).toBe(r.total);
        for (const s of r.subrows.filter((s) => s.kind === "subcategory")) expect(m.full.links.find((l) => l.target === `sub:${r.id}:${s.id}`)!.amount).toBe(s.total);
        // The ribbons to the subcategories add up to the category less its whole-category Budget remainders (they stop at the category).
        const whole = rows.filter((x) => ms.includes(x.month) && x.direction === "out" && x.categoryId === r.id && x.subcategoryId === null).reduce((a, x) => a + (x.remainder ?? 0), 0);
        const subLinks = m.full.links.filter((l) => l.source === `out:${r.id}`);
        if (subLinks.length) expect(subLinks.reduce((a, l) => a + l.amount, 0)).toBe(r.total - whole);
        const none = r.subrows.find((s) => s.kind === "none");
        if (none && r.subrows.some((s) => s.kind === "subcategory")) expect(m.full.links.find((l) => l.target === `sub:${r.id}:none`)!.amount).toBe(none.total);
      }
      for (const r of t.transfers?.rows ?? []) {
        if (r.total > 0) expect(link(m, `transfer-in:${r.accountId}`, "available")!.amount).toBe(r.total);
        if (r.total < 0) expect(link(m, "available", `transfer-out:${r.accountId}`)!.amount).toBe(-r.total);
      }
    }
  }
});

test("order follows the table and does not depend on the amounts", () => {
  const keys: [string | null, string | null][] = [["pay", null], ["c1", "c1-Dentiste"], ["c1", "c1-Kine"], ["c1", null], ["c2", null], ["c3", "c3-Sport"], [null, null]];
  const make = (scale: (i: number) => number) =>
    keys.flatMap(([c, s], i) => [row(1, c, s, "out", scale(i)), row(1, c ?? "pay", null, "in", scale(keys.length - i) * 10)]);
  const a = model(make((i) => 1000 + i * 7), {}, [transfer(1, "a1", 5)]);
  const b = model(make((i) => 90000000 - i * 12345), {}, [transfer(1, "a1", 5)]);
  const orderOf = (m: FlowModel) => m.nodes.filter((n) => n.kind !== "drawn" && n.kind !== "saved").map((n) => n.id);
  expect(orderOf(a).filter((i) => !i.startsWith("others"))).toEqual(orderOf(b).filter((i) => !i.startsWith("others")));
  expect(ids(a, 2).slice(0, 3)).toEqual(["out:pay", "out:c1", "out:c2"]);
});

test("layout puts nodes in the model's order whatever the amounts, and sizes the columns", () => {
  const m = model([row(1, "pay", null, "in", 1000000), row(1, "c1", "c1-Kine", "out", 10), row(1, "c1", "c1-Dentiste", "out", 90000), row(1, "c2", null, "out", 5), row(1, "c3", null, "out", 800000), row(1, "c1", null, "out", 3)]);
  const placed = layoutFlow(m, { width: 900, height: 600 });
  for (const column of [0, 1, 2, 3]) {
    const ys = placed.nodes.filter((n) => n.column === column).sort((a, b) => a.order - b.order).map((n) => n.y0);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
  }
  expect(placed.nodes.find((n) => n.id === "available")!.x1 - placed.nodes.find((n) => n.id === "available")!.x0).toBe(12);
  expect(placed.links).toHaveLength(m.links.length);
  expect(placed.links.every((l) => typeof l.source === "string" && l.width > 0)).toBe(true);
  expect(layoutFlow({ nodes: [], links: [] }, { width: 10, height: 10 })).toEqual({ nodes: [], links: [] });
});

test("height: 14px per node of the busiest column plus 340, between 460 and 900", () => {
  expect(flowHeight(model([row(1, "c2", null, "out", 5)]))).toBe(460);
  const many = { nodes: Array.from({ length: 60 }, (_, i) => ({ column: 2, id: String(i) })) } as unknown as FlowModel;
  expect(flowHeight(many)).toBe(900);
  expect(flowHeight({ nodes: Array.from({ length: 10 }, () => ({ column: 2 })) } as unknown as FlowModel)).toBe(480);
});
