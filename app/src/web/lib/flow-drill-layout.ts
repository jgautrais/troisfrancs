/** Geometry of the mobile Flow chart: a left bar, the bars of the rows, and one ribbon each. Positions only. */
import { layoutFlow, type FlowLink, type FlowNode } from "./flow-model";
import type { DrillView } from "./flow-drill";

/** DESIGN.md, "Sizes", Mobile: bar 14px, padding 6px, 44px per row plus 16px, at least 300px; labels up to 56 % of the width, 200px at most. */
export const DRILL_BAR_WIDTH = 14;
export const DRILL_NODE_PADDING = 6;
export const DRILL_ROW_HEIGHT = 44;
export const DRILL_MARGIN = 8;
export const DRILL_MIN_HEIGHT = 300;
export const DRILL_LABEL_SHARE = 0.56;
export const DRILL_LABEL_MAX = 200;

export const drillHeight = (rows: number): number => Math.max(DRILL_MIN_HEIGHT, rows * DRILL_ROW_HEIGHT + 2 * DRILL_MARGIN);

export interface DrillBar {
  node: FlowNode;
  y0: number;
  y1: number;
  /** Centre of the row of the label (the tap area), which the bar meets with a leader when they differ. */
  rowY: number;
}

export interface DrillRibbon {
  id: string;
  node: FlowNode;
  /** Vertical centres at the left bar and at the row's bar, and the thickness. */
  y0: number;
  y1: number;
  width: number;
}

export interface DrillGeometry {
  width: number;
  height: number;
  /** Where the bars of the rows are (their right edge), and the width the labels have after them. */
  plotWidth: number;
  labelWidth: number;
  left: { y0: number; y1: number };
  bars: DrillBar[];
  ribbons: DrillRibbon[];
}

export function drillGeometry(view: DrillView, width: number): DrillGeometry {
  const height = drillHeight(view.rows.length);
  const labelWidth = Math.min(DRILL_LABEL_MAX, Math.round(width * DRILL_LABEL_SHARE));
  const plotWidth = Math.max(DRILL_BAR_WIDTH * 2 + 4, width - labelWidth);
  if (!view.left || view.rows.length === 0) return { width, height, plotWidth, labelWidth, left: { y0: 0, y1: 0 }, bars: [], ribbons: [] };

  const left = view.left;
  const nodes: FlowNode[] = [{ ...left, column: 0 }, ...view.rows.map((r) => ({ ...r.node, column: 2 as const }))];
  const links: FlowLink[] = view.rows.map((r) => ({ source: left.id, target: r.node.id, amount: r.node.amount, planned: 0, share: 0, categoryShare: null, href: null }));
  const placed = layoutFlow({ nodes, links }, { width: plotWidth, height: height - 2 * DRILL_MARGIN, nodeWidth: DRILL_BAR_WIDTH, nodePadding: DRILL_NODE_PADDING });
  const byId = new Map(placed.nodes.map((n) => [n.id, n]));
  const leftPlaced = byId.get(left.id)!;
  const shift = (y: number) => y + DRILL_MARGIN;
  return {
    width,
    height,
    plotWidth,
    labelWidth,
    left: { y0: shift(leftPlaced.y0), y1: shift(leftPlaced.y1) },
    bars: view.rows.map((r, i) => {
      const p = byId.get(r.node.id)!;
      return { node: r.node, y0: shift(p.y0), y1: shift(p.y1), rowY: DRILL_MARGIN + i * DRILL_ROW_HEIGHT + DRILL_ROW_HEIGHT / 2 };
    }),
    ribbons: placed.links.map((l) => ({ id: l.target, node: view.rows.find((r) => r.node.id === l.target)!.node, y0: shift(l.y0), y1: shift(l.y1), width: l.width })),
  };
}
