/**
 * What the Flow chart draws, with no Svelte: paints, highlight, labels, bubble, the "Données" tables and the text summary,
 * all computed from the model of `flow-model.ts`. The component only renders what these functions return.
 */
import { formatAmount } from "../../shared/money";
import { amountText, flowFacts, isGapNode, percentText, type Locale } from "./flow-format";
import { busiestColumn, layoutFlow, type FlowLink, type FlowModel, type FlowNode, type PlacedLink, type PlacedNode } from "./flow-model";
import { swatchColor } from "./workspace-menu";

/** What fills a node or a ribbon: a Swatch, `--ink`, `--ink-muted`, or the hatching of the gap. Never a literal colour. */
export type Paint = { kind: "swatch"; color: string } | { kind: "ink" } | { kind: "muted" } | { kind: "hatch" };

export const linkKey = (l: Pick<FlowLink, "source" | "target">) => `${l.source}>${l.target}`;

export function paintOf(node: FlowNode): Paint {
  if (node.kind === "available") return { kind: "ink" };
  if (node.kind === "drawn" || node.kind === "saved") return { kind: "hatch" };
  if (node.kind === "transfer-in" || node.kind === "transfer-out") return { kind: "muted" };
  if (node.swatch === null) return { kind: "muted" };
  return { kind: "swatch", color: swatchColor(node.swatch) };
}

/** "Sans sous-catégorie" and "Autres" are drawn paler. */
export const nodeOpacity = (node: FlowNode): number => (node.kind === "subcategory" && node.variant !== "regular" ? 0.7 : 1);

export const LINK_OPACITY = 0.4;
export const HIGHLIGHT = { linked: 0.68, other: 0.1, gap: 0.3, node: 0.45 } as const;

/** Labels of a column, top to bottom: each at its node's centre, pushed down to leave `step` between two, then back up at the bottom. */
export function placeLabels(items: readonly { center: number }[], { min, max, step }: { min: number; max: number; step: number }): { y: number; moved: boolean }[] {
  const ys = items.map((i) => i.center);
  for (let i = 0; i < ys.length; i++) {
    ys[i] = Math.max(ys[i]!, i === 0 ? min : ys[i - 1]! + step);
  }
  for (let i = ys.length - 1; i >= 0; i--) {
    const limit = i === ys.length - 1 ? max : ys[i + 1]! - step;
    if (ys[i]! > limit) ys[i] = limit;
  }
  return ys.map((y, i) => ({ y, moved: Math.abs(y - items[i]!.center) > 0.5 }));
}

/** Average advance of the label fonts (12px sans, 11px mono), in px: enough to keep a label in its margin. */
const CHAR_WIDTH = 6.6;

/** The name, cut with an ellipsis so that name, a space and `rest` fit in `room` px. The full name stays in the bubble and the table. */
export function fitName(name: string, room: number, rest: string): string {
  const chars = Math.floor(room / CHAR_WIDTH) - rest.length - 1;
  if (name.length <= chars) return name;
  return `${name.slice(0, Math.max(0, chars - 1)).trimEnd()}…`;
}

export interface SceneLabel {
  name: string;
  amount: string;
  percent: string;
  x: number;
  y: number;
  anchor: "start" | "end" | "middle";
  moved: boolean;
  /** The name on a first line, the figures on a second one under it (the label of "Available", above its node). */
  stacked: boolean;
  /** The 1px mark joining a moved label to its node. */
  leader: { x1: number; y1: number; x2: number; y2: number } | null;
}

export interface SceneNode extends PlacedNode {
  paint: Paint;
  opacity: number;
  label: SceneLabel;
}

export interface SceneLink extends PlacedLink {
  key: string;
  /** Path of the centre line, to stroke with `width`. */
  d: string;
  paint: Paint;
  opacity: number;
  gap: boolean;
}

export interface Scene {
  nodes: SceneNode[];
  links: SceneLink[];
  width: number;
  height: number;
}

export const LABEL_STEP = 14;
/** Room above the nodes: two lines of the label of "Available". */
const TOP = 40;
const BOTTOM = 8;
const GAP_LEFT = 8;

export interface SceneOptions {
  width: number;
  height: number;
  locale: Locale;
  currency: string;
}

/** Side margins hold the labels: at most 26 % of the width each. */
export const sideMargin = (width: number): number => Math.min(width * 0.26, 260);

export function buildScene(model: Pick<FlowModel, "nodes" | "links">, opts: SceneOptions): Scene {
  const { width, height, locale, currency } = opts;
  if (model.nodes.length === 0) return { nodes: [], links: [], width, height };
  const margin = sideMargin(width);
  const layout = layoutFlow(model, { width: Math.max(1, width - 2 * margin), height: Math.max(1, height - TOP - BOTTOM) });
  const nodes = layout.nodes.map((n) => ({ ...n, x0: n.x0 + margin, x1: n.x1 + margin, y0: n.y0 + TOP, y1: n.y1 + TOP }));
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const labelled = new Map<string, SceneLabel>();
  for (const column of [0, 1, 2, 3] as const) {
    const inColumn = nodes.filter((n) => n.column === column).sort((a, b) => a.order - b.order);
    const nextX = nodes.find((n) => n.column === column + 1)?.x0;
    const parts = (n: PlacedNode) => {
      const amount = amountText(n.amount, locale, currency);
      const percent = percentText(n.share, locale);
      const room = column === 0 ? n.x0 - GAP_LEFT - 4 : nextX !== undefined && column === 2 ? nextX - n.x1 - 2 * GAP_LEFT : width - n.x1 - GAP_LEFT - 4;
      return { name: column === 1 ? n.name : fitName(n.name, room, `${amount} · ${percent}`), amount, percent };
    };
    if (column === 1) {
      for (const n of inColumn) labelled.set(n.id, { ...parts(n), x: (n.x0 + n.x1) / 2, y: n.y0 - 8 - LABEL_STEP, anchor: "middle", moved: false, stacked: true, leader: null });
      continue;
    }
    const placed = placeLabels(
      inColumn.map((n) => ({ center: (n.y0 + n.y1) / 2 })),
      { min: TOP / 2, max: height - BOTTOM / 2, step: LABEL_STEP },
    );
    inColumn.forEach((n, i) => {
      const left = column === 0;
      const x = left ? n.x0 - GAP_LEFT : n.x1 + GAP_LEFT;
      const { y, moved } = placed[i]!;
      const edge = left ? n.x0 : n.x1;
      const cy = (n.y0 + n.y1) / 2;
      labelled.set(n.id, {
        ...parts(n),
        x,
        y,
        anchor: left ? "end" : "start",
        moved,
        stacked: false,
        leader: moved ? { x1: edge, y1: cy, x2: x + (left ? 3 : -3), y2: y } : null,
      });
    });
  }

  const sceneNodes: SceneNode[] = nodes.map((n) => ({ ...n, paint: paintOf(n), opacity: nodeOpacity(n), label: labelled.get(n.id)! }));
  const sceneById = new Map(sceneNodes.map((n) => [n.id, n]));
  const links: SceneLink[] = layout.links.map((placed) => {
    // The layout starts at 0: its ribbons move down with the nodes, or they would end above them.
    const l = { ...placed, y0: placed.y0 + TOP, y1: placed.y1 + TOP };
    const s = byId.get(l.source)!;
    const t = byId.get(l.target)!;
    const x0 = s.x1;
    const x1 = t.x0;
    const mid = (x0 + x1) / 2;
    const end = s.kind === "available" || (t.kind !== "available" && t.column > s.column) ? t : s;
    const paintNode = sceneById.get(end.id)!;
    const gap = isGapNode(end);
    return {
      ...l,
      key: linkKey(l),
      d: `M${x0},${l.y0} C${mid},${l.y0} ${mid},${l.y1} ${x1},${l.y1}`,
      paint: paintNode.paint,
      opacity: gap ? 1 : LINK_OPACITY,
      gap,
    };
  });
  return { nodes: sceneNodes, links, width, height };
}

export type FlowTarget = { kind: "node"; id: string } | { kind: "link"; key: string };

/** Opacities of nodes and ribbons while `target` is hovered or focused; null at rest. Hovering a ribbon lights it and its two nodes. */
export function highlightOf(model: Pick<FlowModel, "nodes" | "links">, target: FlowTarget | null): { nodes: Record<string, number>; links: Record<string, number> } | null {
  if (target === null) return null;
  const kindOf = new Map(model.nodes.map((n) => [n.id, n.kind]));
  const lit = new Set<string>();
  const links: Record<string, number> = {};
  for (const l of model.links) {
    const key = linkKey(l);
    const linked = target.kind === "node" ? l.source === target.id || l.target === target.id : key === target.key;
    if (linked) {
      links[key] = HIGHLIGHT.linked;
      lit.add(l.source);
      lit.add(l.target);
    } else {
      links[key] = isGapNode({ kind: kindOf.get(l.target)! }) || isGapNode({ kind: kindOf.get(l.source)! }) ? HIGHLIGHT.gap : HIGHLIGHT.other;
    }
  }
  if (target.kind === "node") lit.add(target.id);
  const nodes: Record<string, number> = {};
  for (const n of model.nodes) nodes[n.id] = lit.has(n.id) ? 1 : HIGHLIGHT.node;
  return { nodes, links };
}

export interface FlowTexts {
  ofTotal: (percent: string) => string;
  ofCategory: (percent: string, category: string) => string;
  planned: (amount: string) => string;
  unfold: string;
  fold: string;
  open: string;
  drawnCaption: string;
  savedCaption: string;
}

interface Format {
  locale: Locale;
  currency: string;
  texts: FlowTexts;
}

export interface Bubble {
  name: string;
  paint: Paint;
  amount: string;
  /** "1 % du total · 19 % de Loisirs" */
  share: string;
  planned: string | null;
  members: { name: string; amount: string }[];
  caption: string | null;
  /** What a click does: open the operations, unfold "Autres", or nothing. */
  action: "open" | "unfold" | null;
  actionText: string | null;
  href: string | null;
}

export function bubbleOf(target: FlowTarget, model: Pick<FlowModel, "nodes" | "links">, f: Format): Bubble {
  const money = (n: number) => formatAmount(n, f.locale, f.currency);
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const categoryName = (categoryId: string | null) => model.nodes.find((n) => n.kind === "expense" && n.categoryId === categoryId)?.name ?? "";
  let name: string;
  let paint: Paint;
  let data: { amount: number; planned: number; share: number; categoryShare: number | null; href: string | null; categoryId: string | null };
  let node: FlowNode | null = null;
  if (target.kind === "node") {
    node = byId.get(target.id)!;
    name = node.name;
    paint = paintOf(node);
    data = node;
  } else {
    const link = model.links.find((l) => linkKey(l) === target.key)!;
    const s = byId.get(link.source)!;
    const t = byId.get(link.target)!;
    name = `${s.name} → ${t.name}`;
    const end = s.kind === "available" || t.column > s.column ? t : s;
    paint = paintOf(end);
    data = { ...link, categoryId: end.categoryId };
  }
  const share = [f.texts.ofTotal(percentText(data.share, f.locale))];
  if (data.categoryShare !== null) share.push(f.texts.ofCategory(percentText(data.categoryShare, f.locale), categoryName(data.categoryId)));
  const unfoldable = node?.variant === "others" && node.kind === "subcategory";
  const gap = node !== null && isGapNode(node);
  const action = unfoldable ? "unfold" : data.href !== null ? "open" : null;
  return {
    name,
    paint,
    amount: money(data.amount),
    share: share.join(" · "),
    planned: data.planned > 0 ? f.texts.planned(money(data.planned)) : null,
    members: unfoldable ? node!.members.map((m) => ({ name: m.name, amount: money(m.amount) })) : [],
    caption: gap ? (node!.kind === "drawn" ? f.texts.drawnCaption : f.texts.savedCaption) : null,
    action,
    actionText: action === "unfold" ? f.texts.unfold : action === "open" ? f.texts.open : null,
    href: action === "open" ? data.href : null,
  };
}

export interface SummaryTexts {
  empty: (period: string) => string;
  text: (p: {
    period: string;
    income: string;
    expenses: string;
    gap: { label: string; amount: string } | null;
    top: { name: string; percent: string } | null;
    topIncome: { name: string; percent: string } | null;
  }) => string;
  drawn: string;
  saved: string;
}

/** The visually hidden paragraph describing the chart. */
export function flowSummary(model: Pick<FlowModel, "empty" | "total" | "nodes">, f: { locale: Locale; currency: string; period: string; texts: SummaryTexts }): string {
  const facts = flowFacts(model);
  if (!facts) return f.texts.empty(f.period);
  const money = (n: number) => formatAmount(n, f.locale, f.currency);
  const named = (t: { name: string; shareBp: number } | null) => (t ? { name: t.name, percent: percentText(t.shareBp, f.locale) } : null);
  return f.texts.text({
    period: f.period,
    income: money(facts.income),
    expenses: money(facts.expenses),
    gap: facts.gap ? { label: facts.gap.kind === "drawn" ? f.texts.drawn : f.texts.saved, amount: money(facts.gap.amount) } : null,
    top: named(facts.topExpense),
    topIncome: named(facts.topIncome),
  });
}

export { busiestColumn };
