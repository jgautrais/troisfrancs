/** The text summary and the "Données" tables of the mobile Flow chart, from the model (the full detail, "Autres" unfolded). */
import type { FlowModel, FlowNode } from "./flow-model";

export interface FlowSummaryFacts {
  total: number;
  /** Everything that leaves "Available" except the gap. */
  expenses: number;
  gap: { kind: "drawn" | "saved"; amount: number } | null;
  /** The largest expense Category and its share of the total, in basis points. */
  top: { name: string; shareBp: number } | null;
}

export function summaryFacts(model: FlowModel): FlowSummaryFacts | null {
  if (model.empty) return null;
  const nodes = model.nodes;
  const gapNode = nodes.find((n) => n.kind === "drawn" || n.kind === "saved");
  const expenses = nodes.filter((n) => n.column === 2 && n.kind !== "saved").reduce((a, n) => a + n.amount, 0);
  const categories = nodes.filter((n) => n.kind === "expense" && n.variant === "regular");
  const top = categories.reduce<FlowNode | null>((best, n) => (best === null || n.amount > best.amount ? n : best), null);
  return {
    total: model.total,
    expenses,
    gap: gapNode ? { kind: gapNode.kind as "drawn" | "saved", amount: gapNode.amount } : null,
    top: top ? { name: top.name, shareBp: top.share } : null,
  };
}

export type NodeTypeKey = "income" | "available" | "expense" | "subcategory" | "transfer-in" | "transfer-out" | "gap" | "others";

export const nodeTypeKey = (n: FlowNode): NodeTypeKey =>
  n.variant === "others" ? "others" : n.kind === "drawn" || n.kind === "saved" ? "gap" : (n.kind as NodeTypeKey);

export interface NodeTableRow {
  name: string;
  type: NodeTypeKey;
  amount: number;
  shareBp: number;
  planned: number;
}

export interface LinkTableRow {
  from: string;
  to: string;
  amount: number;
}

export function dataTables(model: FlowModel): { nodes: NodeTableRow[]; links: LinkTableRow[] } {
  const names = new Map(model.full.nodes.map((n) => [n.id, n.name]));
  return {
    nodes: model.full.nodes.map((n) => ({ name: n.name, type: nodeTypeKey(n), amount: n.amount, shareBp: n.share, planned: n.planned })),
    links: model.full.links.map((l) => ({ from: names.get(l.source) ?? l.source, to: names.get(l.target) ?? l.target, amount: l.amount })),
  };
}
