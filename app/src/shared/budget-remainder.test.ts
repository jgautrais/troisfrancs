import { expect, test } from "bun:test";
import { spread, trackBudgets, type TrackBudget, type TrackRevision } from "./budget-remainder";

const rev = (month: string, amount: number, extra: Partial<TrackRevision> = {}): TrackRevision => ({ month, amount, active: true, projected: false, accountId: null, ...extra });
const budget = (id: string, extra: Partial<TrackBudget> = {}): TrackBudget => ({
  id,
  categoryId: "food",
  subcategoryId: null,
  parentCategoryId: null,
  currency: "EUR",
  period: "month",
  startMonth: "2026-01",
  revisions: [rev("2026-01", 50000)],
  ...extra,
});
const used = (byMonth: Record<number, number>) => Array.from({ length: 12 }, (_, i) => byMonth[i + 1] ?? 0);
const track = (b: TrackBudget[], c: Record<string, number[]>, today = "2026-12-14", year = 2026) => trackBudgets(b, new Map(Object.entries(c)), year, today);
const remainders = (m: ReturnType<typeof track>, id: string) => m.get(id)!.map((x) => x.remainder);

test("spread keeps the total exact and gives the extra units to the first part", () => {
  expect(spread(1000, 3)).toEqual([334, 333, 333]);
  expect(spread(0, 3)).toEqual([0, 0, 0]);
  expect(spread(5, 1)).toEqual([5]);
  expect(spread(5, 0)).toEqual([]);
});

test("monthly: remainder is amount minus consumed, 0 when exceeded, only from the current month", () => {
  const m = track([budget("b")], { b: used({ 10: 70000, 11: 1000, 12: 30000 }) }, "2026-11-15");
  expect(m.get("b")!.slice(8).map((x) => [x.month, x.amount, x.consumed, x.remainder])).toEqual([
    ["2026-09", 50000, 0, null],
    ["2026-10", 50000, 70000, null],
    ["2026-11", 50000, 1000, 49000],
    ["2026-12", 50000, 30000, 20000],
  ]);
  expect(track([budget("b")], { b: used({ 12: 70000 }) }).get("b")![11].remainder).toBe(0);
});

test("a refund lowers the consumed amount (negative net outflow) but never lifts the remainder above the amount", () => {
  expect(track([budget("b")], { b: used({ 12: -2000 }) }).get("b")![11]).toMatchObject({ consumed: -2000, remainder: 50000 });
  // 100 spent, 300 refunded: consumed -200, remainder the amount (not amount + 200).
  expect(track([budget("b", { revisions: [rev("2026-01", 500)] })], { b: used({ 12: -200 }) }).get("b")![11]).toMatchObject({ consumed: -200, remainder: 500 });
  expect(track([budget("b")], { b: used({ 12: 20000 }) }).get("b")![11].remainder).toBe(30000);
});

test("yearly: refunds cannot lift the envelope above the amount in force before it is spread", () => {
  const b = budget("y", { period: "year", revisions: [rev("2026-01", 120000)] });
  const m = track([b], { y: used({ 3: -50000 }) }, "2026-10-05").get("y")!;
  expect(m.slice(9).map((x) => x.remainder)).toEqual([40000, 40000, 40000]);
});

test("nesting: the cap applies to the category remainder after the subcategory remainders are deducted", () => {
  const parent = budget("p", { revisions: [rev("2026-01", 50000)] });
  const sub = budget("s", { categoryId: null, subcategoryId: "bread", parentCategoryId: "food", revisions: [rev("2026-01", 20000, { projected: true, accountId: "a" })] });
  const m = track([parent, sub], { p: used({ 12: -9000 }), s: used({ 12: -9000 }) });
  // The subcategory is capped at 20000; the category: min(50000, 50000 + 9000 - 20000) = 39000, and its own amount when refunds are large.
  expect(m.get("s")![11].remainder).toBe(20000);
  expect(m.get("p")![11].remainder).toBe(39000);
  const big = track([parent, sub], { p: used({ 12: -90000 }), s: used({ 12: 0 }) });
  expect(big.get("p")![11].remainder).toBe(50000);
});

test("the current month keeps its remainder on its last day, a month that is over has none", () => {
  expect(track([budget("b")], {}, "2026-12-31").get("b")![11].remainder).toBe(50000);
  expect(track([budget("b")], {}, "2027-01-01").get("b")![11].remainder).toBeNull();
});

test("horizon: the end of next calendar year", () => {
  const m = track([budget("b")], {}, "2026-12-14", 2027);
  expect(m.get("b")!.every((x) => x.remainder === 50000)).toBe(true);
  expect(track([budget("b")], {}, "2026-12-14", 2028).get("b")!.every((x) => x.remainder === null)).toBe(true);
  expect(track([budget("b")], {}, "2026-02-01", 2027).get("b")!.every((x) => x.remainder === 50000)).toBe(true);
});

test("start month and inactive months have no line", () => {
  const b = budget("b", { startMonth: "2026-03", revisions: [rev("2026-03", 100), rev("2026-06", 100, { active: false }), rev("2026-09", 200)] });
  const m = track([b], {}, "2026-01-10").get("b")!;
  expect(m.map((x) => x.month)).toEqual(["2026-03", "2026-04", "2026-05", "2026-09", "2026-10", "2026-11", "2026-12"]);
  expect(m.find((x) => x.month === "2026-09")).toMatchObject({ amount: 200, remainder: 200 });
});

test("yearly: the remainder of the envelope is spread over the months left, the extra on the current month", () => {
  const b = budget("y", { period: "year", revisions: [rev("2026-01", 120000)] });
  const m = track([b], { y: used({ 1: 50000, 9: 10000 }) }, "2026-10-05").get("y")!;
  // 120000 - 60000 = 60000 over Oct, Nov, Dec.
  expect(m.slice(9).map((x) => x.remainder)).toEqual([20000, 20000, 20000]);
  expect(m.slice(0, 9).every((x) => x.remainder === null)).toBe(true);
  const odd = track([b], { y: used({ 1: 100001 }) }, "2026-10-05").get("y")!;
  expect(odd.slice(9).map((x) => x.remainder)).toEqual([6667, 6666, 6666]);
  expect(odd.slice(9).reduce((a, x) => a + x.remainder!, 0)).toBe(19999);
  expect(track([b], { y: used({ 1: 500000 }) }, "2026-10-05").get("y")![11].remainder).toBe(0);
});

test("yearly revised in September (1200 to 1500): the limit of the whole year changes, past months do not", () => {
  const b = budget("y", { period: "year", revisions: [rev("2026-01", 120000), rev("2026-09", 150000)] });
  const m = track([b], { y: used({ 2: 30000 }) }, "2026-09-02").get("y")!;
  expect(m.find((x) => x.month === "2026-08")).toMatchObject({ amount: 120000, remainder: null });
  expect(m.slice(8).map((x) => [x.amount, x.remainder])).toEqual([[150000, 30000], [150000, 30000], [150000, 30000], [150000, 30000]]);
});

test("yearly: cumulative consumed and envelope per month", () => {
  const b = budget("y", { period: "year", startMonth: "2026-02", revisions: [rev("2026-02", 1000)] });
  const m = track([b], { y: used({ 1: 5, 2: 10, 3: 20 }) }, "2027-06-01").get("y")!;
  expect(m.slice(0, 3).map((x) => x.cumulative)).toEqual([
    { consumed: 15, envelope: 1000 },
    { consumed: 35, envelope: 1000 },
    { consumed: 35, envelope: 1000 },
  ]);
});

test("nesting: a category deducts the remainders of its active, projected subcategory budgets only", () => {
  const parent = budget("p", { revisions: [rev("2026-01", 50000)] });
  const projected = budget("s1", { categoryId: null, subcategoryId: "bread", parentCategoryId: "food", revisions: [rev("2026-01", 20000, { projected: true, accountId: "a" })] });
  const measuring = budget("s2", { categoryId: null, subcategoryId: "fruit", parentCategoryId: "food", revisions: [rev("2026-01", 10000)] });
  const orphan = budget("s3", { categoryId: null, subcategoryId: "meat", parentCategoryId: "food", revisions: [rev("2026-01", 8000, { projected: true, accountId: null })] });
  const other = budget("s4", { categoryId: null, subcategoryId: "x", parentCategoryId: "other", revisions: [rev("2026-01", 9000, { projected: true, accountId: "a" })] });
  const m = track([parent, projected, measuring, orphan, other], { p: used({ 12: 10000 }), s1: used({ 12: 5000 }) });
  // Category consumed 10000 (whole category); s1 remainder 15000 is deducted: 50000 - 10000 - 15000.
  expect(m.get("p")![11].remainder).toBe(25000);
  expect(m.get("s1")![11].remainder).toBe(15000);
  expect(m.get("s2")![11].remainder).toBe(10000);
});

test("nesting: the subcategory is deducted only on the months it is active", () => {
  const parent = budget("p");
  const sub = budget("s", { categoryId: null, subcategoryId: "bread", parentCategoryId: "food", revisions: [rev("2026-01", 20000, { projected: true, accountId: "a" }), rev("2027-01", 20000, { active: false, projected: true, accountId: "a" })] });
  expect(track([parent, sub], {}, "2026-12-14", 2027).get("p")![0].remainder).toBe(50000);
  expect(track([parent, sub], {}).get("p")![11].remainder).toBe(30000);
});
