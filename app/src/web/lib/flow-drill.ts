/**
 * The mobile form of the Flow chart (DESIGN.md, "Mobile drill-down"): two columns at a time. Pure state and rows, no drawing:
 * the model of `flow-model.ts` goes in, the rows of the visible level, the content of the bottom sheet and the reducers of
 * the taps come out.
 */
import type { FlowMember, FlowModel, FlowNode } from "./flow-model";

export type DrillSide = "out" | "in";

export interface DrillState {
  /** "out": Expenses (default), "in": Income. Not kept in the address. */
  side: DrillSide;
  /** Node id of the expense Category open at level 2, or null at level 1. */
  category: string | null;
  /** Ids of the Categories whose "Autres" is unfolded. */
  others: ReadonlySet<string>;
}

export const initialDrill = (): DrillState => ({ side: "out", category: null, others: new Set() });

/** Changing the side returns to level 1. */
export const toggleSide = (state: DrillState, side: DrillSide): DrillState => ({ ...state, side, category: null });

export const back = (state: DrillState): DrillState => ({ ...state, category: null });

/** Unfolds or folds back the "Autres" of a Category (its id, not its node id). */
export function toggleOthers(state: DrillState, categoryId: string): DrillState {
  const others = new Set(state.others);
  if (!others.delete(categoryId)) others.add(categoryId);
  return { ...state, others };
}

export interface DrillRow {
  node: FlowNode;
  /** Basis points of the total (the share of the Category is in the sheet only). */
  shareBp: number;
  /** A tap opens level 2 (the "›"). */
  drills: boolean;
}

export interface DrillView {
  level: 1 | 2;
  side: DrillSide;
  /** The node of the left bar: "Available", or the open Category. */
  left: FlowNode | null;
  rows: DrillRow[];
  /** Ribbons run from the rows to the left bar (Income side) instead of the other way. */
  reversed: boolean;
  /** Name of the open Category (the breadcrumb). */
  crumb: string | null;
  /** The chip "Replier" is shown: "Autres" of the open Category is unfolded. */
  canFold: boolean;
}

/** Categories that open a level 2: those with Subcategory nodes in the full model. */
const hasChildren = (model: FlowModel, node: FlowNode) => node.kind === "expense" && node.variant === "regular" && model.full.nodes.some((n) => n.column === 3 && n.categoryId === node.categoryId);

/** The rows of the visible level. `model` is built with `state.others` as its open "Autres". */
export function drillView(model: FlowModel, state: DrillState): DrillView {
  const available = model.nodes.find((n) => n.id === "available") ?? null;
  const open = state.side === "out" && state.category ? model.nodes.find((n) => n.id === state.category && hasChildren(model, n)) : undefined;
  if (open) {
    return {
      level: 2,
      side: "out",
      left: open,
      rows: model.nodes.filter((n) => n.column === 3 && n.categoryId === open.categoryId).map((node) => ({ node, shareBp: node.share, drills: false })),
      reversed: false,
      crumb: open.name,
      canFold: state.others.has(open.categoryId!),
    };
  }
  const column = state.side === "out" ? 2 : 0;
  return {
    level: 1,
    side: state.side,
    left: available,
    rows: model.nodes.filter((n) => n.column === column).map((node) => ({ node, shareBp: node.share, drills: state.side === "out" && hasChildren(model, node) })),
    reversed: state.side === "in",
    crumb: null,
    canFold: false,
  };
}

export type TapResult = { kind: "drill"; state: DrillState } | { kind: "sheet"; node: FlowNode };

/** A tap on a row: a Category with Subcategories opens level 2 (level 1, Expenses only); everything else opens the sheet. */
export function tapRow(model: FlowModel, state: DrillState, node: FlowNode): TapResult {
  if (state.side === "out" && state.category === null && hasChildren(model, node)) return { kind: "drill", state: { ...state, category: node.id } };
  return { kind: "sheet", node };
}

export interface SheetContent {
  node: FlowNode;
  name: string;
  amount: number;
  planned: number;
  shareBp: number;
  /** A Subcategory only. */
  categoryShareBp: number | null;
  /** The Operations page; null for "Available", "Autres" and the gap nodes. */
  href: string | null;
  /** The short note of a gap node. */
  caption: "drawn" | "saved" | null;
  canUnfold: boolean;
  members: FlowMember[];
}

export function sheetContent(node: FlowNode): SheetContent {
  return {
    node,
    name: node.name,
    amount: node.amount,
    planned: node.planned,
    shareBp: node.share,
    categoryShareBp: node.categoryShare,
    href: node.href,
    caption: node.kind === "drawn" ? "drawn" : node.kind === "saved" ? "saved" : null,
    canUnfold: node.variant === "others",
    members: node.members,
  };
}

export interface SourceSegment {
  node: FlowNode;
  amount: number;
}

/** The stacked bar under "Available": one segment per income node, the gap ("Puisé dans l'épargne") last. */
export const sourcesBar = (model: FlowModel): SourceSegment[] => model.nodes.filter((n) => n.column === 0).map((node) => ({ node, amount: node.amount }));

/** "57 %", "3,3 %", "<0,1 %" for a non-zero share under a tenth of a percent: one decimal under 10 %, none from 10 %. */
export function formatShare(bp: number, locale: string): string {
  const sign = locale.startsWith("fr") ? "\u202f%" : "%";
  if (bp > 0 && bp < 10) return `<${new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(0.1)}${sign}`;
  const percent = bp / 100;
  const digits = percent < 10 ? 1 : 0;
  return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(percent)}${sign}`;
}

/** An amount in whole units of its currency ("1 235 €"): the labels of the rows have no decimals. */
export function formatWhole(minor: number, locale: string, currency: string): string {
  const digits = new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(minor / 10 ** digits);
}
