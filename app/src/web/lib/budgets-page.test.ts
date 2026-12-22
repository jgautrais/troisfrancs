import { describe, expect, test } from "bun:test";
import type { TrackMonth } from "../../shared/budget-remainder";
import type { CategoryNode } from "./category-manage";
import { amountPlural, gauge, budgetErrorKey, budgetRow, dashboardGroups, budgetRows, budgetsLostWith, nestedBudgetIds, focusMonth, formatMonth, inactiveSince, monthRows, targetOf, type Budget, type BudgetTracking } from "./budgets-page";

const TODAY = "2026-12-14";

const categories: CategoryNode[] = [
  { id: "food", name: "Food", swatch: "red", operationCount: 0, subcategories: [{ id: "out", categoryId: "food", name: "Restaurants", operationCount: 0 }, { id: "bread", categoryId: "food", name: "Bread", operationCount: 0 }] },
  { id: "fun", name: "Fun", swatch: "blue", operationCount: 0, subcategories: [] },
];

const rev = (month: string, amount: number, over: Partial<Budget["revisions"][number]> = {}) => ({ month, amount, active: true, projected: false, accountId: null, ...over });
const budget = (over: Partial<Budget> = {}): Budget => ({ id: "b", categoryId: "food", subcategoryId: null, currency: "EUR", period: "month", startMonth: "2026-01", revisions: [rev("2026-01", 50000)], ...over });
/** A line as the API gives it: the derived figures follow the given amount, consumed and cumulative. */
const line = (month: string, over: Partial<TrackMonth> = {}): TrackMonth => {
  const base = { month, amount: 50000, consumed: 0, remainder: null, ...over };
  const limit = base.cumulative?.envelope ?? base.amount;
  const used = base.cumulative?.consumed ?? base.consumed;
  const above = used > limit;
  return { limit, used, over: above, overBy: above ? used - limit : 0, percent: used <= 0 || limit <= 0 ? 0 : Math.min(100, Math.round((used / limit) * 100)), periodConsumed: base.consumed, periodRemainder: base.remainder, reserved: [], ...base };
};
const tracked = (id: string, months: TrackMonth[], period: "month" | "year" = "month"): BudgetTracking => ({ id, currency: "EUR", period, months });
const ctx = { year: 2026, today: TODAY };
const rowOf = (b: Budget, t?: BudgetTracking, year = 2026) => budgetRow(b, targetOf(b, categories)!, t, { year, today: TODAY });

describe("targetOf", () => {
  test("a category Budget names the category; a subcategory Budget its parent's colour and position", () => {
    expect(targetOf(budget(), categories)).toMatchObject({ name: "Food", parent: null, swatch: "red", order: [0, -1] });
    expect(targetOf(budget({ categoryId: null, subcategoryId: "bread" }), categories)).toMatchObject({ name: "Bread", parent: "Food", swatch: "red", subcategoryId: "bread", order: [0, 1] });
  });
  test("a category that is gone gives nothing", () => {
    expect(targetOf(budget({ categoryId: "gone" }), categories)).toBeNull();
  });
});

describe("focusMonth", () => {
  const months = [line("2026-03"), line("2026-11"), line("2026-12")];
  test("the current month in the current year, else the last month before it, else the first", () => {
    expect(focusMonth(months, 2026, "2026-12-14")!.month).toBe("2026-12");
    expect(focusMonth(months, 2026, "2026-10-01")!.month).toBe("2026-03");
    expect(focusMonth([line("2026-11")], 2026, "2026-05-01")!.month).toBe("2026-11");
  });
  test("the last month of a past year, the first of a future one, none without line", () => {
    expect(focusMonth(months, 2025, TODAY)!.month).toBe("2026-12");
    expect(focusMonth(months, 2027, TODAY)!.month).toBe("2026-03");
    expect(focusMonth([], 2026, TODAY)).toBeNull();
  });
});

describe("budgetRow", () => {
  test("monthly: the month's limit, consumed, remainder and bar", () => {
    const row = rowOf(budget(), tracked("b", [line("2026-12", { consumed: 33000, remainder: 17000 })]));
    expect([row.limit, row.consumed, row.remainder, row.over, row.percent, row.openable]).toEqual([50000, 33000, 17000, false, 66, true]);
  });
  test("over the limit: overBy, a full bar, the API's remainder", () => {
    const row = rowOf(budget(), tracked("b", [line("2026-12", { consumed: 54500, remainder: 0 })]));
    expect([row.over, row.overBy, row.percent, row.remainder]).toEqual([true, 4500, 100, 0]);
  });
  test("a negative consumed amount (refunds): empty bar, never over, the value kept", () => {
    const row = rowOf(budget(), tracked("b", [line("2026-12", { consumed: -2000, remainder: 50000 })]));
    expect([row.consumed, row.percent, row.over, row.overBy]).toEqual([-2000, 0, false, 0]);
  });
  test("a month with no remainder (past year) keeps null", () => {
    const row = rowOf(budget(), tracked("b", [line("2025-12", { consumed: 100 })]), 2025);
    expect(row.remainder).toBeNull();
  });
  test("yearly: the cumulative against the envelope, the remainder of the whole period as the API gives it", () => {
    const month = line("2026-12", { amount: 120000, consumed: 1000, remainder: 2000, periodRemainder: 5000, cumulative: { consumed: 90000, envelope: 120000 } });
    const early = line("2026-11", { amount: 120000, remainder: null, cumulative: { consumed: 80000, envelope: 120000 } });
    const row = rowOf(budget({ period: "year" }), tracked("b", [early, month], "year"));
    expect([row.limit, row.consumed, row.remainder, row.percent]).toEqual([120000, 90000, 5000, 75]);
  });
  test("yearly over its envelope: remainder 0 as the API gives it", () => {
    const month = line("2026-12", { amount: 1000, remainder: 0, cumulative: { consumed: 1500, envelope: 1000 } });
    const row = rowOf(budget({ period: "year" }), tracked("b", [month], "year"));
    expect([row.over, row.overBy, row.remainder]).toEqual([true, 500, 0]);
  });
  test("inactive now: flagged, no bar notice, still openable with lines", () => {
    const b = budget({ revisions: [rev("2026-01", 50000), rev("2026-10", 50000, { active: false })] });
    const row = rowOf(b, tracked("b", [line("2026-01"), line("2026-09")]));
    expect(row.inactive).toBe(true);
    expect(row.notice).toEqual({ kind: "inactive", since: "2026-10" });
    expect(row.openable).toBe(true);
  });
  test("no line in the year: starts later, or nothing", () => {
    const later = rowOf(budget({ startMonth: "2027-02", revisions: [rev("2027-02", 1)] }), undefined);
    expect([later.notice, later.openable]).toEqual([{ kind: "starts", month: "2027-02" }, false]);
    expect(rowOf(budget({ startMonth: "2026-01" }), undefined, 2025).notice).toEqual({ kind: "starts", month: "2026-01" });
    expect(rowOf(budget({ startMonth: "2024-01", revisions: [rev("2024-01", 1)] }), undefined, 2025).notice).toEqual({ kind: "none" });
  });
  test("projected only while an account carries it", () => {
    expect(rowOf(budget({ revisions: [rev("2026-01", 1, { projected: true, accountId: "a" })] })).projected).toBe(true);
    expect(rowOf(budget({ revisions: [rev("2026-01", 1, { projected: true, accountId: null })] })).projected).toBe(false);
  });
});

describe("inactiveSince", () => {
  test("the start of the run of inactive revisions that reaches the month", () => {
    const b = budget({ revisions: [rev("2026-01", 1), rev("2026-03", 1, { active: false }), rev("2026-05", 2, { active: false })] });
    expect(inactiveSince(b, "2026-12")).toBe("2026-03");
    expect(inactiveSince(b, "2026-02")).toBeNull();
  });
  test("a reactivated Budget is not inactive; created inactive: since its start", () => {
    expect(inactiveSince(budget({ revisions: [rev("2026-01", 1, { active: false }), rev("2026-06", 1)] }), "2026-12")).toBeNull();
    expect(inactiveSince(budget({ revisions: [rev("2026-01", 1, { active: false })] }), "2026-12")).toBe("2026-01");
  });
});

describe("budgetRows", () => {
  const food = budget({ id: "f" });
  const sub = budget({ id: "s", categoryId: null, subcategoryId: "out", revisions: [rev("2026-01", 30000, { projected: true, accountId: "a" })] });
  const fun = budget({ id: "u", categoryId: "fun" });
  const off = budget({ id: "o", categoryId: "food", currency: "USD", revisions: [rev("2026-01", 1, { active: false })] });
  const year: { budgets: BudgetTracking[]; year: number; horizon: string } = {
    year: 2026,
    horizon: "2027-12-31",
    budgets: [
      tracked("f", [line("2026-12", { consumed: 10000, remainder: 10000, reserved: [{ budgetId: "s", amount: 30000 }] })]),
      tracked("s", [line("2026-12", { amount: 30000, consumed: 0, remainder: 30000 })]),
      tracked("u", [line("2026-12", { consumed: 100, remainder: 49900 })]),
      tracked("o", [line("2026-12")]),
    ],
  };
  const rows = budgetRows([fun, off, sub, food], categories, year, ctx);
  test("active first in the order of the categories, a subcategory under its category, inactive last", () => {
    expect(rows.map((r) => r.budget.id)).toEqual(["f", "s", "u", "o"]);
  });
  test("a category Budget lists what its projected subcategory Budgets keep", () => {
    expect(rows[0]!.reserved).toEqual([{ name: "Restaurants", amount: 30000 }]);
    expect(rows[1]!.reserved).toEqual([]);
  });
});

describe("monthRows", () => {
  test("twelve months, gaps without line, state of each", () => {
    const b = budget();
    const row = rowOf(b, tracked("b", [line("2026-10", { consumed: 60000 }), line("2026-11", { consumed: 100 }), line("2026-12", { consumed: 1, remainder: 49999 })]));
    const months = monthRows(row, 2026, TODAY);
    expect(months).toHaveLength(12);
    expect(months[0]).toMatchObject({ budget: null, actual: null, state: "none" });
    expect(months[9]!.state).toBe("over");
    expect(months[10]!.state).toBe("past");
    expect(months[11]).toMatchObject({ state: "now", remainder: 49999 });
  });
  test("yearly shows the cumulative", () => {
    const b = budget({ period: "year" });
    const row = rowOf(b, tracked("b", [line("2026-12", { amount: 9, consumed: 2, cumulative: { consumed: 7, envelope: 9 } })], "year"));
    expect(monthRows(row, 2026, TODAY)[11]).toMatchObject({ budget: 9, actual: 7 });
  });
});

describe("formatMonth", () => {
  test("names in the language of the app", () => {
    expect(formatMonth("2027-01", "fr")).toBe("janvier 2027");
    expect(formatMonth("2027-01", "en")).toBe("January 2027");
    expect(formatMonth("2027-01", "en", "long")).toBe("January");
  });
});

describe("budgetsLostWith", () => {
  const all = [budget({ id: "f" }), budget({ id: "s", categoryId: null, subcategoryId: "out" }), budget({ id: "u", categoryId: "fun" })];
  test("a category takes its own Budgets and those of its subcategories", () => {
    expect(budgetsLostWith(all, categories[0]!).map((b) => b.id)).toEqual(["f", "s"]);
  });
  test("a subcategory only its own", () => {
    expect(budgetsLostWith(all, categories[0]!, "out").map((b) => b.id)).toEqual(["s"]);
  });
});

describe("budgetErrorKey", () => {
  test("a duplicate sits under the category, a past month under the month", () => {
    expect(budgetErrorKey("budget_exists")).toEqual({ key: "budget_error_exists", field: "category" });
    expect(budgetErrorKey("month_past").field).toBe("month");
    expect(budgetErrorKey("invalid_amount").field).toBe("amount");
    expect(budgetErrorKey("???")).toEqual({ key: "budget_error_generic", field: null });
  });
});


describe("dashboardGroups", () => {
  const withMonths = (b: Budget, months: TrackMonth[]) => ({ ...b, months });
  const dash = (budgets: ReturnType<typeof withMonths>[]) => ({ year: 2026, horizon: "2027-12-31", budgets });
  test("groups the rows by currency, in the order of the categories inside a group", () => {
    const groups = dashboardGroups(
      dash([
        withMonths(budget({ id: "usd", categoryId: "fun", currency: "USD" }), [line("2026-12")]),
        withMonths(budget({ id: "fun", categoryId: "fun" }), [line("2026-12")]),
        withMonths(budget({ id: "food" }), [line("2026-12")]),
      ]),
      categories,
      TODAY,
    );
    expect(groups.map((g) => [g.currency, g.rows.map((r) => r.budget.id)])).toEqual([["EUR", ["food", "fun"]], ["USD", ["usd"]]]);
  });
  test("a Budget without a line, or turned off now, is left out; no Budget gives no group", () => {
    const off = budget({ id: "off", revisions: [rev("2026-01", 100), rev("2026-11", 100, { active: false })] });
    expect(dashboardGroups(dash([withMonths(budget({ id: "empty" }), []), withMonths(off, [line("2026-12")])]), categories, TODAY)).toEqual([]);
    expect(dashboardGroups(dash([]), categories, TODAY)).toEqual([]);
  });
  test("the card is the one of the Budgets page: figures of the current month", () => {
    const [group] = dashboardGroups(dash([withMonths(budget(), [line("2026-12", { consumed: 60000, remainder: null })])]), categories, TODAY);
    expect(group!.rows[0]).toMatchObject({ limit: 50000, consumed: 60000, over: true, percent: 100 });
  });
});

describe("nestedBudgetIds", () => {
  const entry = (id: string, over: Partial<Budget>) => { const b = budget({ id, ...over }); return { budget: b, target: targetOf(b, categories)! }; };
  test("a subcategory Budget is nested only under the Budget of its category, above it, in the same currency", () => {
    const rows = [
      entry("fun", { categoryId: "fun" }),
      entry("alone", { categoryId: null, subcategoryId: "out" }),
      entry("food", { categoryId: "food" }),
      entry("under", { categoryId: null, subcategoryId: "bread" }),
      entry("usd", { categoryId: null, subcategoryId: "bread", currency: "USD" }),
    ];
    expect([...nestedBudgetIds(rows)]).toEqual(["under"]);
  });
});

describe("the figures of a Budget row", () => {
  test("the bar is on a scale of the larger of the limit and the spent amount", () => {
    expect(gauge(20000, 5000, false)).toEqual({ fill: 25, excess: 0 });
    expect(gauge(20000, 20000, false)).toEqual({ fill: 100, excess: 0 });
    expect(gauge(10000, 40000, true)).toEqual({ fill: 25, excess: 75 });
    expect(gauge(0, 500, true)).toEqual({ fill: 0, excess: 100 });
  });

  test("refunds (a negative spent amount) leave the bar empty", () => {
    expect(gauge(20000, -500, false)).toEqual({ fill: 0, excess: 0 });
  });

  test("French takes the singular below two units, whatever the decimals of the currency", () => {
    expect(amountPlural(0, "EUR", "fr")).toBe("one");
    expect(amountPlural(150, "EUR", "fr")).toBe("one");
    expect(amountPlural(-100, "EUR", "fr")).toBe("one");
    expect(amountPlural(200, "EUR", "fr")).toBe("many");
    expect(amountPlural(150, "JPY", "fr")).toBe("many");
    expect(amountPlural(150000000, "EUR", "fr")).toBe("many");
  });
});
