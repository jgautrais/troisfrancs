import { expect, test } from "bun:test";
import { drillGeometry, drillHeight } from "./flow-drill-layout";
import type { DrillView } from "./flow-drill";
import type { FlowNode } from "./flow-model";

const node = (id: string, amount: number, column: 0 | 1 | 2 | 3 = 2): FlowNode => ({
  id, column, kind: "expense", variant: "regular", name: id, categoryId: id, subcategoryId: null, accountId: null, swatch: "blue",
  amount, planned: 0, share: 0, categoryShare: null, href: null, order: 0, members: [],
});
const view = (amounts: number[]): DrillView => ({
  level: 1, side: "out", left: node("available", amounts.reduce((a, b) => a + b, 0), 1),
  rows: amounts.map((a, i) => ({ node: node(`n${i}`, a), shareBp: 0, drills: false })), reversed: false, crumb: null, canFold: false,
});

test("44px per row plus 16px, at least 300px", () => {
  expect(drillHeight(3)).toBe(300);
  expect(drillHeight(10)).toBe(456);
});

test("one bar, one ribbon and one row centre per row; rows touch every 44px", () => {
  const g = drillGeometry(view([600, 300, 100]), 375);
  expect(g.bars).toHaveLength(3);
  expect(g.ribbons).toHaveLength(3);
  expect(g.bars.map((b) => b.rowY)).toEqual([30, 74, 118]);
  expect(g.bars[0]!.y0).toBeLessThan(g.bars[1]!.y0);
});

test("labels take 56 % of the width, 200px at most", () => {
  expect(drillGeometry(view([1]), 300).labelWidth).toBe(168);
  expect(drillGeometry(view([1]), 700).labelWidth).toBe(200);
});

test("the ribbons fill the left bar", () => {
  const g = drillGeometry(view([600, 300, 100]), 375);
  expect(g.ribbons.reduce((a, r) => a + r.width, 0)).toBeCloseTo(g.left.y1 - g.left.y0, 3);
});

test("no rows, no geometry", () => {
  const g = drillGeometry({ ...view([]), left: null }, 375);
  expect(g.bars).toEqual([]);
});
