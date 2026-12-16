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

test("a month states its limit, what is used against it, over, overBy and the fill of the bar", () => {
  const m = track([budget("b")], { b: used({ 10: 33000, 11: 54500, 12: -2000 }) }, "2026-10-05").get("b")!;
  const at = (month: string) => m.find((x) => x.month === month)!;
  expect([at("2026-10").limit, at("2026-10").used, at("2026-10").over, at("2026-10").overBy, at("2026-10").percent]).toEqual([50000, 33000, false, 0, 66]);
  expect([at("2026-11").over, at("2026-11").overBy, at("2026-11").percent]).toEqual([true, 4500, 100]);
  // Refunds: empty bar, never over.
  expect([at("2026-12").used, at("2026-12").over, at("2026-12").overBy, at("2026-12").percent]).toEqual([-2000, false, 0, 0]);
});

test("yearly: limit is the envelope, used the cumulative; the period figures cover the whole calendar year", () => {
  const b = budget("y", { period: "year", revisions: [rev("2026-01", 120000)] });
  const m = track([b], { y: used({ 1: 90000, 11: 10000, 12: 5000 }) }, "2026-11-10").get("y")!;
  const nov = m.find((x) => x.month === "2026-11")!;
  expect([nov.limit, nov.used, nov.percent, nov.over]).toEqual([120000, 100000, 83, false]);
  // 120000 - 105000 = 15000 left, spread over November and December; the year consumed is the same on every month.
  expect(m.map((x) => x.periodConsumed)).toEqual(Array(12).fill(105000));
  expect(m.map((x) => x.periodRemainder)).toEqual(Array(12).fill(15000));
});

test("yearly: the period remainder is capped like the envelope, null when no month is open", () => {
  const b = budget("y", { period: "year", revisions: [rev("2026-01", 1000)] });
  expect(track([b], { y: used({ 3: -500 }) }).get("y")![0].periodRemainder).toBe(1000);
  expect(track([b], {}, "2028-01-01", 2026).get("y")![0].periodRemainder).toBeNull();
});

test("monthly: the period figures are the month's own", () => {
  const m = track([budget("b")], { b: used({ 12: 12000 }) }).get("b")!;
  expect([m[11].periodConsumed, m[11].periodRemainder, m[0].periodConsumed, m[0].periodRemainder]).toEqual([12000, 38000, 0, null]);
});

test("a monthly category Budget lists what its projected subcategory Budgets keep, month by month", () => {
  const parent = budget("p");
  const kept = budget("s1", { categoryId: null, subcategoryId: "bread", parentCategoryId: "food", revisions: [rev("2026-01", 20000, { projected: true, accountId: "a" })] });
  const measuring = budget("s2", { categoryId: null, subcategoryId: "fruit", parentCategoryId: "food", revisions: [rev("2026-01", 10000)] });
  const m = track([parent, kept, measuring], { s1: used({ 12: 5000 }) });
  expect(m.get("p")![11].reserved).toEqual([{ budgetId: "s1", amount: 15000 }]);
  expect(m.get("p")![0].reserved).toEqual([]);
  expect(m.get("s1")![11].reserved).toEqual([]);
});

const yearly = (...revisions: TrackRevision[]) => budget("y", { period: "year", revisions });
const yrem = (b: TrackBudget, c: number[], today: string) => track([b], { y: c }, today).get("y")!.map((x) => x.remainder);

test("yearly, future revision: it counts now in the months it covers (1200 to 1500 from September, 500 used on June 15)", () => {
  const r = yrem(yearly(rev("2026-01", 120000), rev("2026-09", 150000)), used({ 1: 50000 }), "2026-06-15");
  expect(r.slice(0, 5)).toEqual([null, null, null, null, null]);
  expect(r.slice(5)).toEqual([10000, 10000, 10000, 17500, 17500, 17500, 17500]);
  expect(r.slice(5).reduce((a, x) => a! + x!, 0)).toBe(150000 - 50000);
});

test("yearly, future revision: the cap applies to the envelope in force, the raise is added on top", () => {
  // Refunds lift the base only up to the 1200 envelope; the raise of 300 comes on top.
  const r = yrem(yearly(rev("2026-01", 120000), rev("2026-09", 150000)), used({ 1: -9000 }), "2026-06-15");
  expect(r.slice(5).reduce((a, x) => a! + x!, 0)).toBe(150000);
});

test("yearly, future revision: a decrease is taken off the months covered, never below 0", () => {
  const b = yearly(rev("2026-01", 120000), rev("2026-09", 60000));
  expect(yrem(b, used({ 1: 50000 }), "2026-06-15").slice(5)).toEqual([10000, 10000, 10000, 0, 0, 0, 0]);
  const c = yearly(rev("2026-01", 120000), rev("2026-09", 90000));
  expect(yrem(c, used({ 1: 50000 }), "2026-06-15").slice(5)).toEqual([10000, 10000, 10000, 2500, 2500, 2500, 2500]);
});

test("yearly, future revision: minor units go to the first month of each tranche", () => {
  const r = yrem(yearly(rev("2026-01", 100000), rev("2026-09", 100301)), used({}), "2026-06-15");
  // 100000 / 7 = 14285 r 5; 301 / 4 = 75 r 1.
  expect(r.slice(5)).toEqual([14290, 14285, 14285, 14361, 14360, 14360, 14360]);
  expect(r.slice(5).reduce((a, x) => a! + x!, 0)).toBe(100301);
});

test("yearly, several future revisions: the same rule in cascade", () => {
  const b = yearly(rev("2026-01", 120000), rev("2026-09", 150000), rev("2026-11", 130000));
  // base 10000; +7500 from Sep; -20000 / 2 = -10000 from Nov.
  expect(yrem(b, used({ 1: 50000 }), "2026-06-15").slice(5)).toEqual([10000, 10000, 10000, 17500, 17500, 7500, 7500]);
});

test("yearly, future revision that deactivates months: they have no remainder, the others keep their share", () => {
  const b = yearly(rev("2026-01", 120000), rev("2026-09", 120000, { active: false }), rev("2026-11", 120000));
  const r = yrem(b, used({ 1: 50000 }), "2026-06-15");
  expect(r.slice(5)).toEqual([14000, 14000, 14000, 14000, 14000]); // September and October have no line
});

test("yearly, revision in force at the first open month is the envelope, not a future one", () => {
  const b = yearly(rev("2026-01", 120000), rev("2026-06", 150000));
  expect(yrem(b, used({ 1: 50000 }), "2026-06-15").slice(5).reduce((a, x) => a! + x!, 0)).toBe(100000);
});
