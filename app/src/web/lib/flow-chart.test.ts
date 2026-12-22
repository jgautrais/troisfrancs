import { expect, test } from "bun:test";
import { buildFlowModel, type FlowInput, type FlowModel } from "./flow-model";
import { LABEL_STEP, fitName, bubbleOf, buildScene, flowSummary, highlightOf, linkKey, nodeOpacity, paintOf, placeLabels, type FlowTexts } from "./flow-chart";
import { dataTables, type DataFormat } from "./flow-format";
import { monthsOfYear, type SummaryApiRow, type SummaryTransferRow } from "./summary-table";
import type { CategoryNode } from "./category-manage";

const months = monthsOfYear(2026);
const cat = (id: string, name: string, swatch: string, subs: string[] = []): CategoryNode => ({
  id,
  name,
  swatch,
  operationCount: 0,
  subcategories: subs.map((s) => ({ id: `${id}-${s}`, categoryId: id, name: s, operationCount: 0 })),
});
const tree = [cat("pay", "Salaire", "teal"), cat("c1", "Santé", "plum", ["Dentiste", "Pharmacie", "Kine", "Optique"]), cat("c2", "Maison", "blue"), cat("c3", "Loisirs", "ochre", ["Sport"])];
const row = (month: number, categoryId: string | null, subcategoryId: string | null, direction: "in" | "out", total: number, extra: Partial<SummaryApiRow> = {}): SummaryApiRow => ({
  month: `2026-${String(month).padStart(2, "0")}`,
  categoryId,
  subcategoryId,
  direction,
  total,
  estimated: 0,
  ...extra,
});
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
const accounts = [{ id: "a1", name: "Livret A" }];
const model = (rows: SummaryApiRow[], over: Partial<FlowInput> = {}, transfers: SummaryTransferRow[] = []): FlowModel =>
  buildFlowModel({ workspaceId: "w1", rows, transfers, tree, accounts, months, currency: "EUR", labels, ...over });

// Income and expenses, a transfer, "Autres" in Santé (Kine and Optique under 5 %), a planned part.
const full = [
  row(1, "pay", null, "in", 400000),
  row(1, "c2", null, "out", 100000, { remainder: 20000, planned: 20000 }),
  row(1, "c1", "c1-Dentiste", "out", 60000),
  row(1, "c1", "c1-Pharmacie", "out", 38000),
  row(1, "c1", "c1-Kine", "out", 1000),
  row(1, "c1", "c1-Optique", "out", 1000),
  row(1, "c3", "c3-Sport", "out", 10000),
  row(1, null, null, "out", 5000),
];
const fullTransfers: SummaryTransferRow[] = [{ month: "2026-01", accountId: "a1", total: -30000, estimated: 0 }];
const sets: Record<string, FlowModel> = {
  full: model(full, {}, fullTransfers),
  expensesOnly: model([row(1, "c2", null, "out", 7000), row(1, "c1", "c1-Kine", "out", 3000)]),
  month: model(full, { month: "2026-01" }, fullTransfers),
};
const texts: FlowTexts = {
  ofTotal: (p) => `${p} du total`,
  ofCategory: (p, c) => `${p} de ${c}`,
  planned: (a) => `dont ${a} prévus`,
  unfold: "Déplier « Autres »",
  fold: "Replier « Autres »",
  open: "Voir les opérations",
  drawnCaption: "prélevé",
  savedCaption: "positif",
};
const dataFormat: DataFormat = {
  locale: "fr",
  currency: "EUR",
  types: { income: "Recette", available: "Disponible", expense: "Dépense", subcategory: "Sous-catégorie", "transfer-in": "Virement reçu", "transfer-out": "Virement envoyé", gap: "Écart", others: "Sous-catégories regroupées" },
};
const byId = (m: FlowModel, id: string) => m.nodes.find((n) => n.id === id)!;

test("labels that would touch are moved apart, none is dropped", () => {
  const out = placeLabels([{ center: 10 }, { center: 12 }, { center: 14 }, { center: 200 }], { min: 0, max: 300, step: 14 });
  expect(out.map((o) => o.y)).toEqual([10, 24, 38, 200]);
  expect(out.map((o) => o.moved)).toEqual([false, true, true, false]);
});

test("labels pushed past the bottom come back up", () => {
  const out = placeLabels([{ center: 290 }, { center: 295 }, { center: 298 }], { min: 0, max: 300, step: 14 });
  expect(out.map((o) => o.y)).toEqual([272, 286, 300]);
  expect(out[0]!.moved).toBe(true);
});

test("paints: swatch of the category, ink for Available, muted for transfers and Sans catégorie, hatch for the gap", () => {
  const m = sets.full!;
  expect(paintOf(byId(m, "out:c2"))).toEqual({ kind: "swatch", color: "var(--swatch-blue)" });
  expect(paintOf(byId(m, "available"))).toEqual({ kind: "ink" });
  expect(paintOf(byId(m, "transfer-out:a1"))).toEqual({ kind: "muted" });
  expect(paintOf(byId(m, "out:none"))).toEqual({ kind: "muted" });
  expect(paintOf(byId(m, "saved"))).toEqual({ kind: "hatch" });
  expect(paintOf(byId(m, "sub:c1:c1-Dentiste"))).toEqual({ kind: "swatch", color: "var(--swatch-plum)" });
});

test("pale nodes: Autres and Sans sous-catégorie at 70 %", () => {
  const m = sets.full!;
  expect(nodeOpacity(byId(m, "others:c1"))).toBe(0.7);
  expect(nodeOpacity(byId(m, "out:c2"))).toBe(1);
  expect(nodeOpacity(byId(m, "out:none"))).toBe(1);
  const withNone = model([row(1, "pay", null, "in", 9000), row(1, "c3", "c3-Sport", "out", 1000), row(1, "c3", null, "out", 500)]);
  expect(nodeOpacity(byId(withNone, "sub:c3:none"))).toBe(0.7);
});

test("scene: four columns in the model's order, ribbons take the colour of the other end", () => {
  const m = sets.full!;
  const scene = buildScene(m, { width: 1280, height: 600, locale: "fr", currency: "EUR" });
  expect(scene.nodes.length).toBe(m.nodes.length);
  for (const col of [0, 1, 2, 3]) {
    const ys = scene.nodes.filter((n) => n.column === col).sort((a, b) => a.order - b.order).map((n) => n.y0);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
  }
  const inc = scene.links.find((l) => l.key === linkKey({ source: "in:pay", target: "available" }))!;
  expect(inc.paint).toEqual({ kind: "swatch", color: "var(--swatch-teal)" });
  expect(inc.opacity).toBe(0.4);
  const gap = scene.links.find((l) => l.target === "saved")!;
  expect(gap.paint).toEqual({ kind: "hatch" });
  expect(gap.opacity).toBe(1);
  expect(gap.href).toBeNull();
  const sub = scene.links.find((l) => l.target === "sub:c1:c1-Dentiste")!;
  expect(sub.paint).toEqual({ kind: "swatch", color: "var(--swatch-plum)" });
  expect(sub.href).toContain("/w/w1/");
  for (const n of scene.nodes) expect(n.x0).toBeGreaterThanOrEqual(0);
  for (const n of scene.nodes) expect(n.x1).toBeLessThanOrEqual(1280);
});

test("scene: a ribbon ends on the node it joins, at both ends", () => {
  const scene = buildScene(sets.full!, { width: 1280, height: 600, locale: "fr", currency: "EUR" });
  const byNode = new Map(scene.nodes.map((n) => [n.id, n]));
  for (const l of scene.links) {
    const s = byNode.get(l.source)!;
    const t = byNode.get(l.target)!;
    expect(l.y0 - l.width / 2).toBeGreaterThanOrEqual(s.y0 - 0.01);
    expect(l.y0 + l.width / 2).toBeLessThanOrEqual(s.y1 + 0.01);
    expect(l.y1 - l.width / 2).toBeGreaterThanOrEqual(t.y0 - 0.01);
    expect(l.y1 + l.width / 2).toBeLessThanOrEqual(t.y1 + 0.01);
  }
});

test("scene: every node has a label with name, amount and share; Available's sits above, centred", () => {
  const scene = buildScene(sets.full!, { width: 1280, height: 600, locale: "fr", currency: "EUR" });
  const home = scene.nodes.find((n) => n.id === "out:c2")!;
  expect(home.label.name).toBe("Maison");
  expect(home.label.amount).toBe("1\u202f000\u00a0€");
  expect(home.label.percent).toBe("25\u202f%");
  expect(home.label.anchor).toBe("start");
  const left = scene.nodes.find((n) => n.id === "in:pay")!;
  expect(left.label.anchor).toBe("end");
  const avail = scene.nodes.find((n) => n.id === "available")!;
  expect(avail.label.anchor).toBe("middle");
  expect(avail.label.stacked).toBe(true);
  expect(avail.label.y + LABEL_STEP).toBeLessThan(avail.y0);
  expect(home.label.stacked).toBe(false);
});

test("scene: crowded labels are moved and get a leader, none is omitted", () => {
  const many = model([row(1, "pay", null, "in", 100000), ...["Dentiste", "Pharmacie", "Kine", "Optique"].map((s) => row(1, "c1", `c1-${s}`, "out", 5000))], {}, []);
  const scene = buildScene(many, { width: 1280, height: 460, locale: "fr", currency: "EUR" });
  expect(scene.nodes.every((n) => n.label.name.length > 0)).toBe(true);
  const col3 = scene.nodes.filter((n) => n.column === 3).sort((a, b) => a.label.y - b.label.y);
  for (let i = 1; i < col3.length; i++) expect(col3[i]!.label.y - col3[i - 1]!.label.y).toBeGreaterThanOrEqual(14 - 0.001);
  for (const n of scene.nodes) expect(n.label.leader !== null).toBe(n.label.moved);
});

test("scene: an empty model draws nothing", () => {
  const scene = buildScene(model([]), { width: 1280, height: 460, locale: "fr", currency: "EUR" });
  expect(scene.nodes).toEqual([]);
  expect(scene.links).toEqual([]);
});

test("highlight: a node puts its ribbons at 68 %, others at 10 %, the unrelated gap ribbon at 30 %, unrelated nodes at 45 %", () => {
  const m = sets.full!;
  const h = highlightOf(m, { kind: "node", id: "out:c2" })!;
  expect(h.links[linkKey({ source: "available", target: "out:c2" })]).toBe(0.68);
  expect(h.links[linkKey({ source: "in:pay", target: "available" })]).toBe(0.1);
  expect(h.links[linkKey({ source: "available", target: "saved" })]).toBe(0.3);
  expect(h.nodes["out:c2"]).toBe(1);
  expect(h.nodes["available"]).toBe(1);
  expect(h.nodes["in:pay"]).toBe(0.45);
});

test("highlight: a ribbon lights itself and its two nodes; nothing hovered means the resting look", () => {
  const m = sets.full!;
  const h = highlightOf(m, { kind: "link", key: linkKey({ source: "out:c1", target: "sub:c1:c1-Dentiste" }) })!;
  expect(h.links[linkKey({ source: "out:c1", target: "sub:c1:c1-Dentiste" })]).toBe(0.68);
  expect(h.nodes["out:c1"]).toBe(1);
  expect(h.nodes["sub:c1:c1-Dentiste"]).toBe(1);
  expect(h.nodes["out:c2"]).toBe(0.45);
  expect(highlightOf(m, null)).toBeNull();
});

test("bubble of a subcategory: amount, share of the total and of its category, planned", () => {
  const m = sets.full!;
  const b = bubbleOf({ kind: "node", id: "sub:c1:c1-Dentiste" }, m, { locale: "fr", currency: "EUR", texts });
  expect(b.name).toBe("Dentiste");
  expect(b.amount).toBe("600,00\u00a0€");
  expect(b.share).toBe("15\u202f% du total · 60\u202f% de Santé");
  expect(b.planned).toBeNull();
  expect(b.action).toBe("open");
  const home = bubbleOf({ kind: "node", id: "out:c2" }, m, { locale: "fr", currency: "EUR", texts });
  expect(home.planned).toBe("dont 200,00\u00a0€ prévus");
  expect(home.share).toBe("25\u202f% du total");
});

test("bubble of Autres lists its members and unfolds; of Available and the gap, no link", () => {
  const m = sets.full!;
  const o = bubbleOf({ kind: "node", id: "others:c1" }, m, { locale: "fr", currency: "EUR", texts });
  expect(o.members.map((x) => x.name)).toEqual(["Kine", "Optique"]);
  expect(o.action).toBe("unfold");
  const a = bubbleOf({ kind: "node", id: "available" }, m, { locale: "fr", currency: "EUR", texts });
  expect(a.action).toBeNull();
  const g = bubbleOf({ kind: "node", id: "saved" }, m, { locale: "fr", currency: "EUR", texts });
  expect(g.action).toBeNull();
  expect(g.caption).toBe("positif");
});

test("bubble of a ribbon: from to, amount, opens the operations when terminal", () => {
  const m = sets.full!;
  const b = bubbleOf({ kind: "link", key: linkKey({ source: "available", target: "out:c2" }) }, m, { locale: "fr", currency: "EUR", texts });
  expect(b.name).toBe("Disponible → Maison");
  expect(b.action).toBe("open");
  const none = bubbleOf({ kind: "link", key: linkKey({ source: "in:pay", target: "available" }) }, m, { locale: "fr", currency: "EUR", texts });
  expect(none.action).toBe("open");
});

test("data tables keep every subcategory, with the Autres group as its own row, whatever is unfolded", () => {
  const closed = sets.full!;
  const open = model(full, { openOthers: new Set(["c1"]) }, fullTransfers);
  const a = dataTables(closed, closed, dataFormat);
  const b = dataTables(open, closed, dataFormat);
  expect(b).toEqual(a);
  const names = a.nodes.map((r) => r.name);
  expect(names).toContain("Kine");
  expect(names).toContain("Optique");
  const group = a.nodes.find((r) => r.type === "Sous-catégories regroupées")!;
  expect(group.name).toBe("Autres");
  expect(group.amount).toBe("20,00\u00a0€");
  const dentiste = a.nodes.find((r) => r.name === "Dentiste")!;
  expect(dentiste).toMatchObject({ type: "Sous-catégorie", amount: "600,00\u00a0€", percent: "15\u202f%", planned: "–" });
  expect(a.nodes.find((r) => r.name === "Maison")!.planned).toBe("200,00\u00a0€");
  expect(a.links.find((r) => r.from === "Disponible" && r.to === "Maison")).toMatchObject({ amount: "1\u202f000,00\u00a0€" });
  expect(a.links.some((r) => r.to === "Kine")).toBe(true);
});

test("text summary: period, income, expenses, gap, largest expense category", () => {
  const s = flowSummary(sets.full!, { locale: "fr", currency: "EUR", period: "2026", texts: {
    empty: (p) => `${p} : aucune opération`,
    text: (p) => `${p.period} ; recettes ${p.income} ; dépenses ${p.expenses} ; ${p.gap ? `${p.gap.label} ${p.gap.amount}` : "pas d'écart"} ; première : ${p.top ? `${p.top.name} (${p.top.percent})` : "-"} ; première recette : ${p.topIncome ? `${p.topIncome.name} (${p.topIncome.percent})` : "-"}`,
    drawn: "Puisé dans l'épargne",
    saved: "Épargné",
  } });
  expect(s).toBe("2026 ; recettes 4\u202f000,00\u00a0€ ; dépenses 2\u202f150,00\u00a0€ ; Épargné 1\u202f550,00\u00a0€ ; première : Santé (25\u202f%) ; première recette : Salaire (100\u202f%)");
});

test("text summary of an empty period", () => {
  const s = flowSummary(model([]), { locale: "fr", currency: "EUR", period: "2026", texts: { empty: (p) => `${p} : aucune opération`, text: () => "", drawn: "", saved: "" } });
  expect(s).toBe("2026 : aucune opération");
});

test("a long name is cut with an ellipsis to leave room for the amount and share; a short one is kept", () => {
  expect(fitName("Maison", 300, "1 000 € · 25 %")).toBe("Maison");
  const cut = fitName("A very long name of a category that cannot fit", 160, "1 000 € · 25 %");
  expect(cut.endsWith("…")).toBe(true);
  expect(cut.length).toBeLessThan(20);
  expect(fitName("Zz", 10, "1 000 € · 25 %")).toBe("…");
});

test("the chart draws with tokens only: no literal colour in the component or its module", async () => {
  const here = new URL(".", import.meta.url);
  for (const file of ["flow-chart.ts", "../components/FlowChart.svelte"]) {
    const source = await Bun.file(new URL(file, here)).text();
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
  }
});
