import { expect, test } from "bun:test";
import {
  DEFAULT_NAV,
  chooseCurrency,
  offeredYears,
  parseSummaryNav,
  periodBounds,
  periodMonths,
  reconcileNav,
  summaryNavSearch,
} from "./summary-nav";

test("the offered years: the current one, past years with operations, the next one only when it has operations", () => {
  expect(offeredYears([2022, 2024], 2026)).toEqual([2026, 2024, 2022]);
  expect(offeredYears([2026, 2027, 2030], 2026)).toEqual([2027, 2026]);
  expect(offeredYears([], 2026)).toEqual([2026]);
  expect(offeredYears([2025, 2025], 2026)).toEqual([2026, 2025]);
});

test("a calendar year is its twelve months; the rolling window ends on the current month, included", () => {
  expect(periodMonths(2026, "2026-12-04")[0]).toBe("2026-01");
  expect(periodMonths(2025, "2026-12-04")).toHaveLength(12);
  expect(periodMonths("rolling", "2026-12-04")).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
  const spanning = periodMonths("rolling", "2026-03-31");
  expect(spanning[0]).toBe("2025-04");
  expect(spanning[11]).toBe("2026-03");
});

test("the bounds run from the 1st of the first month to the last day of the last month", () => {
  expect(periodBounds(periodMonths("rolling", "2024-02-10"))).toEqual({ from: "2023-03-01", to: "2024-02-29" });
  expect(periodBounds(periodMonths(2026, "2026-06-01"))).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  expect(periodBounds(periodMonths("rolling", "2026-06-30"))).toEqual({ from: "2025-07-01", to: "2026-06-30" });
});

test("the address holds the period and the currency, only when they differ from the default", () => {
  expect(parseSummaryNav("")).toEqual(DEFAULT_NAV);
  expect(parseSummaryNav("?period=12m&currency=USD")).toEqual({ period: "rolling", currency: "USD" });
  expect(parseSummaryNav("?period=2025")).toEqual({ period: 2025, currency: "" });
  expect(summaryNavSearch(DEFAULT_NAV)).toBe("");
  expect(summaryNavSearch({ period: "rolling", currency: "" })).toBe("?period=12m");
  expect(summaryNavSearch({ period: 2025, currency: "USD" })).toBe("?period=2025&currency=USD");
  const nav = { period: 2024, currency: "CHF" } as const;
  expect(parseSummaryNav(summaryNavSearch(nav))).toEqual(nav);
});

test("an invalid period or currency in the address falls back to the default", () => {
  for (const search of ["?period=abc", "?period=20", "?period=99999", "?period=", "?period=12M", "?currency=eur", "?currency=EURO", "?currency="]) {
    expect(parseSummaryNav(search)).toEqual(DEFAULT_NAV);
  }
  expect(parseSummaryNav("?period=zz&currency=USD")).toEqual({ period: null, currency: "USD" });
});

test("reconcile: an unoffered year or an unknown currency falls back to the default", () => {
  const facts = { years: [2024, 2026], currencies: [{ currency: "EUR", count: 9 }, { currency: "USD", count: 2 }] };
  expect(reconcileNav({ period: 2024, currency: "USD" }, facts, 2026)).toEqual({ period: 2024, currency: "USD" });
  expect(reconcileNav({ period: 2019, currency: "JPY" }, facts, 2026)).toEqual({ period: null, currency: "" });
  expect(reconcileNav({ period: "rolling", currency: "" }, facts, 2026)).toEqual({ period: "rolling", currency: "" });
  // Next year offered only with operations in it.
  expect(reconcileNav({ period: 2027, currency: "" }, facts, 2026).period).toBe(null);
  expect(reconcileNav({ period: 2027, currency: "" }, { ...facts, years: [2027] }, 2026).period).toBe(2027);
  // The default currency has no address of its own: a single currency needs none.
  expect(reconcileNav({ period: null, currency: "USD" }, { years: [], currencies: [{ currency: "USD", count: 1 }] }, 2026).currency).toBe("");
});

test("choosing the default currency drops it from the address", () => {
  const currencies = [{ currency: "EUR", count: 9 }, { currency: "USD", count: 2 }];
  expect(chooseCurrency({ period: 2025, currency: "" }, "USD", currencies)).toEqual({ period: 2025, currency: "USD" });
  expect(chooseCurrency({ period: 2025, currency: "USD" }, "EUR", currencies)).toEqual({ period: 2025, currency: "" });
});
