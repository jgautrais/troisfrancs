/**
 * The model of the Flow chart: nodes and ribbons computed from the answer of the Summary, with no drawing.
 * Every ribbon is a total of the Summary table (`buildSummary` does the sums, in exact minor units); the order of the
 * nodes is the display order of the table, never the amounts. `layoutFlow` hands the model to d3-sankey for the
 * positions only.
 */
import { sankey, type SankeyGraph } from "d3-sankey";
import type { CategoryNode } from "./category-manage";
import { drillHref, type Drill } from "./summary-drill";
import { periodBounds } from "./summary-nav";
import { buildSummary, type SummaryApiRow, type SummaryRowView, type SummaryTransferRow } from "./summary-table";

export type FlowNodeKind = "income" | "available" | "expense" | "subcategory" | "transfer-in" | "transfer-out" | "drawn" | "saved";

/** `none`: "without category" (income, expense) or "without subcategory"; `others`: the group of small subcategories. */
export type FlowNodeVariant = "regular" | "none" | "others";

/** A subcategory folded in "Autres". */
export interface FlowMember {
  subcategoryId: string;
  name: string;
  amount: number;
  planned: number;
}

export interface FlowNode {
  /** Stable between renders: `in:<category>`, `out:<category>`, `sub:<category>:<sub>`, `others:<category>`, ... */
  id: string;
  /** 0 income side, 1 Available, 2 expense side, 3 subcategories. */
  column: 0 | 1 | 2 | 3;
  kind: FlowNodeKind;
  variant: FlowNodeVariant;
  name: string;
  categoryId: string | null;
  subcategoryId: string | null;
  accountId: string | null;
  /** Swatch of the Category (a Subcategory takes its Category's); null for the others. */
  swatch: string | null;
  /** Exact, in minor units, positive. */
  amount: number;
  /** The part of the amount that is planned: future Operations, Occurrences and Budget remainders. */
  planned: number;
  /** Share of the total (what flows through "Available"), in basis points (1 % = 100), rounded half up. */
  share: number;
  /** For a subcategory node: share of its Category, in basis points. */
  categoryShare: number | null;
  /** The Operations page for this figure; null where nothing is behind it ("Available", "Autres", gap nodes). */
  href: string | null;
  /** Position in the column, from the top. */
  order: number;
  /** Only for "Autres": the subcategories it holds, in display order. */
  members: FlowMember[];
}

export interface FlowLink {
  source: string;
  target: string;
  amount: number;
  planned: number;
  share: number;
  categoryShare: number | null;
  href: string | null;
}

export interface FlowModel {
  empty: boolean;
  /** What flows through "Available", in minor units. */
  total: number;
  nodes: FlowNode[];
  links: FlowLink[];
  /** Every subcategory, "Autres" unfolded: the model of the "Données" tables. */
  full: { nodes: FlowNode[]; links: FlowLink[] };
}

export interface FlowLabels {
  noCategory: string;
  noSubcategory: string;
  others: string;
  available: string;
  drawn: string;
  saved: string;
  /** "← Livret A" */
  transferIn: (name: string) => string;
  /** "→ Livret A" */
  transferOut: (name: string) => string;
}

export interface FlowInput {
  workspaceId: string;
  rows: readonly SummaryApiRow[];
  transfers: readonly SummaryTransferRow[];
  /** Categories in display order. */
  tree: CategoryNode[];
  accounts: readonly { id: string; name: string }[];
  /** The twelve months of the Summary. */
  months: readonly string[];
  /** One month of the period: the chart shows that month only. */
  month?: string | null;
  currency: string;
  /** The selected Accounts (the Operations links carry them). */
  selectedAccounts?: readonly string[];
  labels: FlowLabels;
  /** Categories whose "Autres" is open. */
  openOthers?: ReadonlySet<string>;
}

/** Subcategories under this share of their Category are grouped, when at least two are. */
export const OTHERS_THRESHOLD_PERCENT = 5;

/** a * 10000 / b in basis points, rounded half up, in BigInt (never a float). */
function basisPoints(a: number, b: number): number {
  if (b === 0) return 0;
  const n = BigInt(a) * 10000n;
  const d = BigInt(b);
  return Number((2n * n + d) / (2n * d));
}

/** a is strictly under percent % of b, exactly. */
const underPercent = (a: number, b: number, percent: number) => BigInt(a) * 100n < BigInt(b) * BigInt(percent);

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

interface Draft {
  column: FlowNode["column"];
  kind: FlowNodeKind;
  variant?: FlowNodeVariant;
  id: string;
  name: string;
  categoryId?: string | null;
  subcategoryId?: string | null;
  accountId?: string | null;
  swatch?: string | null;
  amount: number;
  planned?: number;
  href?: string | null;
  members?: FlowMember[];
  /** Of the Category (subcategories). */
  parentAmount?: number;
}

/** The nodes and ribbons of the Flow chart, for the period or one month of it. */
export function buildFlowModel(input: FlowInput): FlowModel {
  const { labels } = input;
  const months = input.month ? [input.month] : [...input.months];
  const rows = input.rows.filter((r) => months.includes(r.month));
  const transfers = input.transfers.filter((t) => months.includes(t.month));
  const table = buildSummary(rows, input.tree, months, transfers, input.accounts);
  const [income, expenses] = table.sections;

  const whenDrill: Pick<Drill, "month" | "from" | "to"> = input.month ? { month: input.month } : periodBounds(months.length ? months : input.months);
  const href = (drill: Omit<Drill, "currency" | "accounts" | "month" | "from" | "to">) =>
    months.length === 0 ? null : drillHref(input.workspaceId, { currency: input.currency, accounts: input.selectedAccounts, ...whenDrill, ...drill });

  // The planned part of a cell (future Operations, Occurrences, Budget remainders: what the server sends as `planned`), over the
  // same rows the table keeps. `withoutRemainder` leaves the Budget remainders out (those on a whole Category stop at the Category).
  const known = new Map(input.tree.map((c) => [c.id, c]));
  const kept = (direction: "in" | "out", category: string | null, subcategory?: string | null) =>
    rows.filter((r) => {
      if (r.direction !== direction || r.categoryId !== category) return false;
      if (category !== null && !known.has(category)) return false;
      if (r.subcategoryId !== null && (category === null || !known.get(category)!.subcategories.some((s) => s.id === r.subcategoryId))) return false;
      return subcategory === undefined || r.subcategoryId === subcategory;
    });
  const planned = (direction: "in" | "out", category: string | null, subcategory?: string | null, withoutRemainder = false) =>
    sum(kept(direction, category, subcategory).map((r) => (r.planned ?? 0) - (withoutRemainder ? (r.remainder ?? 0) : 0)));
  // What rests on a whole Category (a Budget remainder): in no subcategory ribbon.
  const wholeRemainder = (category: string) => sum(kept("out", category, null).map((r) => r.remainder ?? 0));
  // The planned part of a transfer node: the planned net, in the direction of the node's total, within what the node holds.
  const plannedTransfer = (accountId: string, total: number) =>
    Math.min(Math.abs(total), Math.max(0, Math.sign(total) * sum(transfers.filter((t) => t.accountId === accountId).map((t) => t.planned ?? 0))));

  const left: Draft[] = [];
  const right: Draft[] = [];
  /** Per expense Category node id: its subcategory drafts (grouped, and fully listed). */
  const subs = new Map<string, { grouped: Draft[]; full: Draft[] }>();

  const categoryDraft = (row: SummaryRowView, direction: "in" | "out"): Draft => {
    const none = row.kind === "none";
    const side = direction === "in" ? "in" : "out";
    return {
      column: direction === "in" ? 0 : 2,
      kind: direction === "in" ? "income" : "expense",
      variant: none ? "none" : "regular",
      id: `${side}:${none ? "none" : row.id}`,
      name: none ? labels.noCategory : row.name,
      categoryId: none ? null : row.id,
      swatch: none ? null : row.swatch,
      amount: row.total,
      planned: planned(direction, none ? null : row.id),
      href: href({ categoryId: none ? null : row.id, direction }),
    };
  };

  for (const row of income.rows) left.push(categoryDraft(row, "in"));
  const transferNodes = (table.transfers?.rows ?? []).filter((t) => t.total !== 0);
  for (const t of transferNodes.filter((r) => r.total > 0))
    left.push({ column: 0, kind: "transfer-in", id: `transfer-in:${t.accountId}`, name: labels.transferIn(t.name), accountId: t.accountId, amount: t.total, planned: plannedTransfer(t.accountId, t.total), href: href({ type: "transfer" }) });
  // "Without category" comes after the transfers on the left: move it behind them.
  const noneLeft = left.findIndex((d) => d.kind === "income" && d.variant === "none");
  if (noneLeft >= 0) left.push(...left.splice(noneLeft, 1));

  for (const row of expenses.rows) {
    const draft = categoryDraft(row, "out");
    right.push(draft);
    if (row.kind === "none") continue;
    const real = row.subrows.filter((s) => s.kind === "subcategory");
    if (real.length === 0) continue;
    const make = (s: SummaryRowView): Draft => ({
      column: 3,
      kind: "subcategory",
      id: `sub:${row.id}:${s.id}`,
      name: s.name,
      categoryId: row.id,
      subcategoryId: s.id,
      swatch: row.swatch,
      amount: s.total,
      planned: planned("out", row.id, s.id),
      href: href({ categoryId: row.id, subcategoryId: s.id, direction: "out" }),
      parentAmount: row.total,
    });
    const full = real.map(make);
    // What the Category holds beyond its subcategories: its operations without one (the Category mixes). A Budget remainder on the
    // whole Category stops at the Category: no node is made up for it.
    const rest = row.total - sum(real.map((s) => s.total)) - wholeRemainder(row.id!);
    if (rest > 0)
      full.push({
        column: 3,
        kind: "subcategory",
        variant: "none",
        id: `sub:${row.id}:none`,
        name: labels.noSubcategory,
        categoryId: row.id,
        subcategoryId: null,
        swatch: row.swatch,
        amount: rest,
        planned: planned("out", row.id, null, true),
        href: href({ categoryId: row.id, subcategoryId: null, direction: "out" }),
        parentAmount: row.total,
      });
    const small = full.filter((d) => d.variant !== "none" && underPercent(d.amount, row.total, OTHERS_THRESHOLD_PERCENT));
    let grouped = full;
    if (small.length >= 2 && !input.openOthers?.has(row.id!)) {
      const members: FlowMember[] = small.map((d) => ({ subcategoryId: d.subcategoryId!, name: d.name, amount: d.amount, planned: d.planned ?? 0 }));
      const others: Draft = {
        column: 3,
        kind: "subcategory",
        variant: "others",
        id: `others:${row.id}`,
        name: labels.others,
        categoryId: row.id,
        swatch: row.swatch,
        amount: sum(members.map((m) => m.amount)),
        planned: sum(members.map((m) => m.planned)),
        href: null,
        members,
        parentAmount: row.total,
      };
      const kept = full.filter((d) => !small.includes(d));
      const none = kept.filter((d) => d.variant === "none");
      grouped = [...kept.filter((d) => d.variant !== "none"), ...none, others];
    }
    subs.set(draft.id, { grouped, full });
  }
  for (const t of transferNodes.filter((r) => r.total < 0))
    right.push({ column: 2, kind: "transfer-out", id: `transfer-out:${t.accountId}`, name: labels.transferOut(t.name), accountId: t.accountId, amount: -t.total, planned: plannedTransfer(t.accountId, t.total), href: href({ type: "transfer" }) });
  const noneRight = right.findIndex((d) => d.kind === "expense" && d.variant === "none");
  if (noneRight >= 0) right.push(...right.splice(noneRight, 1));

  // The gap: the Balance row of the table, on the side that makes inflows equal outflows.
  const balance = table.balance.total;
  if (balance < 0) left.push({ column: 0, kind: "drawn", id: "drawn", name: labels.drawn, amount: -balance });
  if (balance > 0) right.push({ column: 2, kind: "saved", id: "saved", name: labels.saved, amount: balance });

  const inflow = sum(left.map((d) => d.amount));
  const available: Draft = { column: 1, kind: "available", id: "available", name: labels.available, amount: inflow, planned: sum(left.map((d) => d.planned ?? 0)) };

  const build = (pick: "grouped" | "full") => {
    const drafts: Draft[] = [...left, available];
    drafts.push(...right);
    for (const d of right) drafts.push(...(subs.get(d.id)?.[pick] ?? []));
    const order = new Map<number, number>();
    const nodes: FlowNode[] = drafts.map((d) => {
      const at = order.get(d.column) ?? 0;
      order.set(d.column, at + 1);
      return {
        id: d.id,
        column: d.column,
        kind: d.kind,
        variant: d.variant ?? "regular",
        name: d.name,
        categoryId: d.categoryId ?? null,
        subcategoryId: d.subcategoryId ?? null,
        accountId: d.accountId ?? null,
        swatch: d.swatch ?? null,
        amount: d.amount,
        planned: d.planned ?? 0,
        share: basisPoints(d.amount, inflow),
        categoryShare: d.parentAmount === undefined ? null : basisPoints(d.amount, d.parentAmount),
        href: d.href ?? null,
        order: at,
        members: d.members ?? [],
      };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const link = (source: FlowNode, target: FlowNode, end: FlowNode): FlowLink => ({
      source: source.id,
      target: target.id,
      amount: end.amount,
      planned: end.planned,
      share: end.share,
      categoryShare: end.categoryShare,
      href: end.href,
    });
    const avail = byId.get("available")!;
    const links: FlowLink[] = [];
    for (const n of nodes) {
      if (n.column === 0) links.push(link(n, avail, n));
      else if (n.column === 2) links.push(link(avail, n, n));
      else if (n.column === 3) links.push(link(byId.get(`out:${n.categoryId}`)!, n, n));
    }
    // Source order, then target order: with the sorts of d3-sankey off, ribbons stack in the order of the nodes.
    const rank = new Map(nodes.map((n, i) => [n.id, i]));
    links.sort((a, b) => rank.get(a.source)! - rank.get(b.source)! || rank.get(a.target)! - rank.get(b.target)!);
    return { nodes, links };
  };

  const grouped = build("grouped");
  const empty = inflow === 0 || table.isEmpty;
  const full = empty ? { nodes: [], links: [] } : build("full");
  return { empty, total: inflow, nodes: empty ? [] : grouped.nodes, links: empty ? [] : grouped.links, full };
}

/** DESIGN.md, "Sizes". */
export const FLOW_NODE_WIDTH = 12;
export const FLOW_NODE_PADDING = 8;
export const FLOW_NODE_PADDING_DENSE = 11;

/** The number of nodes of the busiest column. */
export const busiestColumn = (model: Pick<FlowModel, "nodes">): number => {
  const counts = [0, 0, 0, 0];
  for (const n of model.nodes) counts[n.column]++;
  return Math.max(...counts);
};

/** Desktop height: 14px per node of the busiest column plus 340px, between 460px and 900px. */
export const flowHeight = (model: Pick<FlowModel, "nodes">): number => Math.min(900, Math.max(460, 14 * busiestColumn(model) + 340));

export interface PlacedNode extends FlowNode {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface PlacedLink extends FlowLink {
  /** Vertical centre of the ribbon at the source and at the target. */
  y0: number;
  y1: number;
  /** Thickness. */
  width: number;
}

/** Positions from d3-sankey. The order of the nodes is the model's: the layout sorts nothing. */
export function layoutFlow(
  model: Pick<FlowModel, "nodes" | "links">,
  size: { width: number; height: number; nodeWidth?: number; nodePadding?: number },
): { nodes: PlacedNode[]; links: PlacedLink[] } {
  if (model.nodes.length === 0) return { nodes: [], links: [] };
  const padding = size.nodePadding ?? (busiestColumn(model) > 12 ? FLOW_NODE_PADDING_DENSE : FLOW_NODE_PADDING);
  const layout = sankey<FlowNode, FlowLink>()
    .nodeId((n) => n.id)
    .nodeAlign((n) => n.column)
    .nodeSort(null)
    .linkSort(null)
    .nodeWidth(size.nodeWidth ?? FLOW_NODE_WIDTH)
    .nodePadding(padding)
    .extent([
      [0, 0],
      [size.width, size.height],
    ]);
  const graph = layout({ nodes: model.nodes.map((n) => ({ ...n })), links: model.links.map((l) => ({ ...l, value: l.amount })) } as SankeyGraph<FlowNode, FlowLink>);
  const nodes = graph.nodes as unknown as PlacedNode[];
  const links = (graph.links as unknown as (PlacedLink & { source: PlacedNode; target: PlacedNode })[]).map((l) => ({
    ...l,
    source: l.source.id,
    target: l.target.id,
  }));
  return { nodes, links };
}
