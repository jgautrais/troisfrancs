import { expect, test } from "bun:test";
import { chartAccount, chartDays, chartView, shiftYear, withPeriod } from "./account-chart";

test("the days of a period, from its first to its last, leap day included", () => {
  expect(chartDays("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  expect(chartDays("2028-02-28", "2028-03-01")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
  expect(chartDays("2026-01-01", "2026-12-31")).toHaveLength(365);
  expect(chartDays("2028-01-01", "2028-12-31")).toHaveLength(366);
});

test("the series of an Account becomes the line of the chart, in the Swatch of the Account", () => {
  const points = [
    { date: "2026-12-01", balance: 100, projected: false },
    { date: "2026-12-02", balance: -50, projected: true },
  ];
  expect(chartAccount({ id: "a1", name: "Main", color: "teal" }, { accountId: "a1", currency: "EUR", points })).toEqual({ id: "a1", name: "Main", swatch: "teal", values: [100, -50] });
});

test("an answer without a series (an Account with nothing to show) is a flat line at zero", () => {
  expect(chartAccount({ id: "a1", name: "Main", color: "teal" }, undefined, 3)).toEqual({ id: "a1", name: "Main", swatch: "teal", values: [0, 0, 0] });
});

test("the short period is the short view; the others are the long view", () => {
  expect(chartView("short")).toBe("short");
  expect(chartView("rolling")).toBe("long");
  expect(chartView(2026)).toBe("long");
});

test("the year buttons move one year, within the years the address can spell", () => {
  expect(shiftYear(2026, -1)).toBe(2025);
  expect(shiftYear(2026, 1)).toBe(2027);
  expect(shiftYear(1000, -1)).toBeNull();
  expect(shiftYear(9999, 1)).toBeNull();
});

test("the period shares the address with the filters of the list: each one changes its own parameters only", () => {
  expect(withPeriod("", "rolling")).toBe("?period=12m");
  expect(withPeriod("?sort=amount&page=2", 2025)).toBe("?sort=amount&page=2&period=2025");
  expect(withPeriod("?period=12m&q=rent", "short")).toBe("?q=rent");
  expect(withPeriod("?period=12m&q=rent", 2024)).toBe("?period=2024&q=rent");
  expect(withPeriod("?period=12m", "short")).toBe("");
  expect(withPeriod("", "short")).toBe("");
});
