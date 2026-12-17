import { expect, test } from "bun:test";
import { balanceSeriesPath, chartData, type BalanceSeriesAnswer } from "./summary-balance";
import { periodBounds, periodMonths } from "./summary-nav";

const accounts = [
  { id: "b", name: "Savings", color: "teal", currency: "EUR" },
  { id: "a", name: "Checking", color: "blue", currency: "EUR" },
  { id: "c", name: "Dollars", color: "ochre", currency: "USD" },
];
const pts = (balances: number[]) => balances.map((balance, i) => ({ date: `2026-12-0${i + 1}`, balance, projected: i > 1 }));
const answer: BalanceSeriesAnswer = {
  series: [
    { accountId: "a", currency: "EUR", points: pts([1, 2, 3]) },
    { accountId: "b", currency: "EUR", points: pts([10, 20, 30]) },
  ],
};

test("the chart lists the accounts in the order of the accounts list, with one value per day", () => {
  expect(chartData(answer, accounts)).toEqual({
    days: ["2026-12-01", "2026-12-02", "2026-12-03"],
    accounts: [
      { id: "b", name: "Savings", swatch: "teal", values: [10, 20, 30] },
      { id: "a", name: "Checking", swatch: "blue", values: [1, 2, 3] },
    ],
  });
});

test("a series of an account the list does not know is left out; no series gives no chart", () => {
  const unknown: BalanceSeriesAnswer = { series: [{ accountId: "zz", currency: "EUR", points: pts([1, 2, 3]) }] };
  expect(chartData(unknown, accounts)).toBeNull();
  expect(chartData({ series: [] }, accounts)).toBeNull();
});

test("the request covers the months of the table: from the 1st of the first to the end of the last", () => {
  const rolling = periodBounds(periodMonths("rolling", "2024-02-10"));
  expect(balanceSeriesPath("w1", rolling, "EUR", [], "2024-02-10")).toBe("/api/workspaces/w1/balance-series?from=2023-03-01&to=2024-02-29&today=2024-02-10&currency=EUR");
  const year = periodBounds(periodMonths(2027, "2026-12-17"));
  expect(balanceSeriesPath("w1", year, "USD", ["a", "b"], "2026-12-17")).toBe("/api/workspaces/w1/balance-series?from=2027-01-01&to=2027-12-31&today=2026-12-17&currency=USD&accountId=a&accountId=b");
});
