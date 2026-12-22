/**
 * What the two forms of the Flow chart (four columns, mobile drill-down) share, with no Svelte: the number formats, the type
 * of a node, the facts of the text summary and the "Données" tables. Each form keeps its own wording; the figures come from here.
 */
import { formatAmount, formatAmountWhole } from "../../shared/money";
import type { FlowModel, FlowNode } from "./flow-model";

export type Locale = string;

/** An amount in whole units of its currency ("1 235 €"): the labels have no decimals. The text comes from `shared/money.ts`. */
export const amountText = formatAmountWhole;

/**
 * A share given in basis points: "57 %", "3,3 %", "<0,1 %" for a non-zero share under a tenth of a percent; one decimal under
 * 10 %, none from 10 %. French puts a narrow no-break space before the sign, English none.
 */
export function percentText(basisPoints: number, locale: Locale): string {
  const sign = locale.startsWith("fr") ? "\u202f%" : "%";
  if (basisPoints > 0 && basisPoints < 10) return `<${new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(0.1)}${sign}`;
  const percent = basisPoints / 100;
  const digits = percent < 10 ? 1 : 0;
  return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(percent)}${sign}`;
}

export type NodeTypeKey = "income" | "available" | "expense" | "subcategory" | "transfer-in" | "transfer-out" | "gap" | "others";

/** The type column of the "Données" table: the two gap nodes share one type. */
export const nodeTypeKey = (n: Pick<FlowNode, "kind" | "variant">): NodeTypeKey =>
  n.variant === "others" ? "others" : n.kind === "drawn" || n.kind === "saved" ? "gap" : n.kind;

export const isGapNode = (n: Pick<FlowNode, "kind">): boolean => n.kind === "drawn" || n.kind === "saved";

export interface FlowFacts {
  /** What flows through "Available". */
  total: number;
  /** The income Categories, not the Transfers in. */
  income: number;
  /** The expense Categories, not the Transfers out. */
  expenses: number;
  gap: { kind: "drawn" | "saved"; amount: number } | null;
  /** The largest expense Category and its share of the total, in basis points. */
  topExpense: { name: string; shareBp: number } | null;
  /** The largest income Category and its share of the total, in basis points. */
  topIncome: { name: string; shareBp: number } | null;
}

/** The figures of the text summary, from the nodes shown (`variant` "regular" only competes for the largest Category). */
export function flowFacts(model: Pick<FlowModel, "empty" | "total" | "nodes">): FlowFacts | null {
  if (model.empty) return null;
  const sum = (kind: FlowNode["kind"]) => model.nodes.filter((n) => n.kind === kind).reduce((a, n) => a + n.amount, 0);
  const top = (kind: FlowNode["kind"]) => {
    let best: FlowNode | null = null;
    for (const n of model.nodes) if (n.kind === kind && n.variant === "regular" && (best === null || n.amount > best.amount)) best = n;
    return best ? { name: best.name, shareBp: best.share } : null;
  };
  const gapNode = model.nodes.find(isGapNode);
  return {
    total: model.total,
    income: sum("income"),
    expenses: sum("expense"),
    gap: gapNode ? { kind: gapNode.kind as "drawn" | "saved", amount: gapNode.amount } : null,
    topExpense: top("expense"),
    topIncome: top("income"),
  };
}

export interface DataFormat {
  locale: Locale;
  currency: string;
  types: Record<NodeTypeKey, string>;
}

export interface DataTables {
  nodes: { name: string; type: string; amount: string; percent: string; planned: string }[];
  links: { from: string; to: string; amount: string }[];
}

/**
 * The "Données" tables: every node of `model.full`, the group "Autres" as a row of its own after its Category's subcategories.
 * `closed` is the model with every "Autres" folded: unfolding changes nothing here. Amounts have their decimals.
 */
export function dataTables(model: Pick<FlowModel, "full">, closed: Pick<FlowModel, "nodes">, f: DataFormat): DataTables {
  const money = (n: number) => formatAmount(n, f.locale, f.currency);
  const row = (n: Pick<FlowNode, "name" | "amount" | "share" | "planned" | "kind" | "variant">) => ({
    name: n.name,
    type: f.types[nodeTypeKey(n)],
    amount: money(n.amount),
    percent: percentText(n.share, f.locale),
    planned: n.planned > 0 ? money(n.planned) : "–",
  });
  const groups = new Map(closed.nodes.filter((n) => n.variant === "others" && n.kind === "subcategory").map((n) => [n.categoryId, n]));
  const nodes: DataTables["nodes"] = [];
  const list = model.full.nodes;
  list.forEach((n, i) => {
    nodes.push(row(n));
    const next = list[i + 1];
    if (n.kind === "subcategory" && groups.has(n.categoryId) && !(next && next.kind === "subcategory" && next.categoryId === n.categoryId)) {
      nodes.push(row(groups.get(n.categoryId)!));
    }
  });
  const names = new Map(list.map((n) => [n.id, n.name]));
  const links = model.full.links.map((l) => ({ from: names.get(l.source)!, to: names.get(l.target)!, amount: money(l.amount) }));
  return { nodes, links };
}
