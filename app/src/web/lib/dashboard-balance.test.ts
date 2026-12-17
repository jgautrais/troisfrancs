import { expect, test } from "bun:test";
import { dashboardBalancePath, dashboardBalanceRange, dashboardBlocks } from "./dashboard-balance";
import type { BalanceSeriesAnswer } from "./summary-balance";

const pts = (balances: number[]) => balances.map((balance, i) => ({ date: `2026-12-${String(i + 1).padStart(2, "0")}`, balance, projected: i > 1 }));
const accounts = [
  { id: "c", name: "Dollars", color: "ochre", currency: "USD" },
  { id: "b", name: "Savings", color: "teal", currency: "EUR" },
  { id: "a", name: "Checking", color: "blue", currency: "EUR" },
];

test("the range is the current month and the next, whole", () => {
  expect(dashboardBalanceRange("2026-12-17")).toEqual({ from: "2026-12-01", to: "2027-01-31" });
  expect(dashboardBalanceRange("2026-01-31")).toEqual({ from: "2026-01-01", to: "2026-02-28" });
  expect(dashboardBalanceRange("2027-01-05")).toEqual({ from: "2027-01-01", to: "2027-02-28" });
  expect(dashboardBalanceRange("2023-12-31")).toEqual({ from: "2023-12-01", to: "2024-01-31" });
  expect(dashboardBalanceRange("2024-01-10")).toEqual({ from: "2024-01-01", to: "2024-02-29" });
  expect(dashboardBalanceRange("2026-11-30")).toEqual({ from: "2026-11-01", to: "2026-12-31" });
});

test("one request asks for every Currency: no Currency, no Account", () => {
  const url = new URL(dashboardBalancePath("w 1", "2026-12-17"), "http://x");
  expect(url.pathname).toBe("/api/workspaces/w%201/balance-series");
  expect([...url.searchParams]).toEqual([["from", "2026-12-01"], ["to", "2027-01-31"], ["today", "2026-12-17"]]);
});

const answer: BalanceSeriesAnswer = {
  series: [
    { accountId: "a", currency: "EUR", points: pts([1, 2, 3]) },
    { accountId: "b", currency: "EUR", points: pts([10, 20, 30]) },
    { accountId: "c", currency: "USD", points: pts([5, 5, 5]) },
  ],
};

test("one block per Currency, in alphabetical order of the code, never mixed", () => {
  const blocks = dashboardBlocks(answer, accounts, "2026-12-02");
  expect(blocks.map((b) => b.currency)).toEqual(["EUR", "USD"]);
  expect(blocks[0]!.accounts.map((a) => a.id)).toEqual(["b", "a"]);
  expect(blocks[1]!.accounts.map((a) => a.id)).toEqual(["c"]);
});

test("the total of the head is the sum of the Accounts on today", () => {
  const blocks = dashboardBlocks(answer, accounts, "2026-12-02");
  expect(blocks.map((b) => b.total)).toEqual([22, 5]);
  expect(blocks[0]!.days).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
});

test("a Currency without series is left out", () => {
  expect(dashboardBlocks({ series: [] }, accounts, "2026-12-02")).toEqual([]);
});
