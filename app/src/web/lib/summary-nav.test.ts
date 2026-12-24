import { expect, test } from "bun:test";
import {
  DEFAULT_NAV,
  accountPeriodMonths,
  accountPeriodSearch,
  parseAccountPeriod,
  chooseCurrency,
  flowMonthSteps,
  reconcileFlow,
  showMonthInFlow,
  offeredYears,
  parseSummaryNav,
  periodBounds,
  periodMonths,
  reconcileAccounts,
  reconcileNav,
  shownAccountIds,
  soloSummaryAccount,
  toggleSummaryAccount,
  summaryNavSearch,
  type SummaryNav,
} from "./summary-nav";

test("the offered years: the current one, past years with operations, the next one only when it has operations", () => {
  expect(offeredYears([2022, 2024], 2026)).toEqual([2026, 2024, 2022]);
  expect(offeredYears([2026, 2027, 2030], 2026)).toEqual([2027, 2026]);
  expect(offeredYears([2026, 2027, 2030], 2026, true)).toEqual([2030, 2027, 2026]);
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
  expect(parseSummaryNav("?period=12m&currency=USD")).toEqual({ period: "rolling", currency: "USD", accounts: [] });
  expect(parseSummaryNav("?period=2025")).toEqual({ period: 2025, currency: "", accounts: [] });
  expect(summaryNavSearch(DEFAULT_NAV)).toBe("");
  expect(summaryNavSearch({ period: "rolling", currency: "", accounts: [] })).toBe("?period=12m");
  expect(summaryNavSearch({ period: 2025, currency: "USD", accounts: [] })).toBe("?period=2025&currency=USD");
  const nav: SummaryNav = { period: 2024, currency: "CHF", accounts: [] };
  expect(parseSummaryNav(summaryNavSearch(nav))).toEqual(nav);
});

test("an invalid period or currency in the address falls back to the default", () => {
  for (const search of ["?period=abc", "?period=20", "?period=99999", "?period=", "?period=12M", "?currency=eur", "?currency=EURO", "?currency="]) {
    expect(parseSummaryNav(search)).toEqual(DEFAULT_NAV);
  }
  expect(parseSummaryNav("?period=zz&currency=USD")).toEqual({ period: null, currency: "USD", accounts: [] });
});

test("reconcile: an unoffered year or an unknown currency falls back to the default", () => {
  const facts = { years: [2024, 2026], currencies: [{ currency: "EUR", count: 9 }, { currency: "USD", count: 2 }] };
  expect(reconcileNav({ period: 2024, currency: "USD", accounts: [] }, facts, 2026)).toEqual({ period: 2024, currency: "USD", accounts: [] });
  expect(reconcileNav({ period: 2019, currency: "JPY", accounts: [] }, facts, 2026)).toEqual({ period: null, currency: "", accounts: [] });
  expect(reconcileNav({ period: "rolling", currency: "", accounts: [] }, facts, 2026)).toEqual({ period: "rolling", currency: "", accounts: [] });
  // Next year offered only with operations in it.
  expect(reconcileNav({ period: 2027, currency: "", accounts: [] }, facts, 2026).period).toBe(null);
  expect(reconcileNav({ period: 2027, currency: "", accounts: [] }, { ...facts, years: [2027] }, 2026).period).toBe(2027);
  // The default currency has no address of its own: a single currency needs none.
  expect(reconcileNav({ period: null, currency: "USD", accounts: [] }, { years: [], currencies: [{ currency: "USD", count: 1 }] }, 2026).currency).toBe("");
});

test("choosing the default currency drops it from the address", () => {
  const currencies = [{ currency: "EUR", count: 9 }, { currency: "USD", count: 2 }];
  expect(chooseCurrency({ period: 2025, currency: "", accounts: [] }, "USD", currencies)).toEqual({ period: 2025, currency: "USD", accounts: [] });
  expect(chooseCurrency({ period: 2025, currency: "USD", accounts: [] }, "EUR", currencies)).toEqual({ period: 2025, currency: "", accounts: [] });
});

const accounts = [
  { id: "a1", currency: "EUR" },
  { id: "a2", currency: "EUR" },
  { id: "a3", currency: "EUR" },
  { id: "u1", currency: "USD" },
];

test("the address holds the accounts as repeated parameters, after the currency; malformed or repeated ids go", () => {
  const nav = { period: 2025, currency: "USD", accounts: ["u1", "u2"] } as const;
  expect(summaryNavSearch({ ...nav, accounts: [...nav.accounts] })).toBe("?period=2025&currency=USD&account=u1&account=u2");
  expect(parseSummaryNav("?period=2025&currency=USD&account=u1&account=u2")).toEqual({ ...nav, accounts: [...nav.accounts] });
  expect(parseSummaryNav("?account=a%20b&account=a1&account=a1&account=").accounts).toEqual(["a1"]);
  expect(summaryNavSearch(DEFAULT_NAV)).toBe("");
});

test("reconcile accounts: unknown accounts go; before the currency is known any account stays; every account is no selection", () => {
  const nav = { ...DEFAULT_NAV, accounts: ["a1", "gone", "u1"] };
  expect(reconcileAccounts(nav, accounts, null).accounts).toEqual(["a1", "u1"]);
  // Another currency than the one shown goes.
  expect(reconcileAccounts(nav, accounts, "EUR").accounts).toEqual(["a1"]);
  expect(reconcileAccounts({ ...DEFAULT_NAV, accounts: ["a1", "a2", "a3"] }, accounts, "EUR").accounts).toEqual([]);
  expect(reconcileAccounts({ ...DEFAULT_NAV, accounts: ["u1"] }, accounts, "USD").accounts).toEqual([]);
  // Nothing to change: the same object comes back.
  const same = { ...DEFAULT_NAV, accounts: ["a1", "a2"] };
  expect(reconcileAccounts(same, accounts, "EUR")).toBe(same);
  expect(reconcileAccounts(DEFAULT_NAV, accounts, "EUR")).toBe(DEFAULT_NAV);
});

test("no selection shows every account: hiding one selects the others, showing it back leaves no selection", () => {
  const eur = accounts.slice(0, 3);
  const hidden = toggleSummaryAccount(DEFAULT_NAV, "a2", eur);
  expect(hidden.accounts).toEqual(["a1", "a3"]);
  expect(shownAccountIds(DEFAULT_NAV, eur)).toEqual(["a1", "a2", "a3"]);
  expect(shownAccountIds(hidden, eur)).toEqual(["a1", "a3"]);
  const two = toggleSummaryAccount(hidden, "a1", eur);
  expect(two.accounts).toEqual(["a3"]);
  // Showing back keeps the order of the accounts list, not the order of the clicks.
  expect(toggleSummaryAccount(two, "a1", eur).accounts).toEqual(["a1", "a3"]);
  expect(toggleSummaryAccount(hidden, "a2", eur).accounts).toEqual([]);
});

test("the last account shown cannot be hidden; an unknown account changes nothing", () => {
  const eur = accounts.slice(0, 3);
  const one = { ...DEFAULT_NAV, accounts: ["a3"] };
  expect(toggleSummaryAccount(one, "a3", eur)).toBe(one);
  expect(toggleSummaryAccount(DEFAULT_NAV, "u1", eur)).toBe(DEFAULT_NAV);
  expect(toggleSummaryAccount(DEFAULT_NAV, "a1", eur.slice(0, 1))).toBe(DEFAULT_NAV);
});

test("showing only one account selects it, a hidden one too; again, or on the only one shown, no selection", () => {
  const eur = accounts.slice(0, 3);
  const nav = { ...DEFAULT_NAV, period: 2025, chart: "flow" as const };
  const one = soloSummaryAccount(nav, "a2", eur);
  expect(one).toEqual({ ...nav, accounts: ["a2"] });
  expect(soloSummaryAccount(one, "a3", eur).accounts).toEqual(["a3"]);
  expect(soloSummaryAccount(one, "a2", eur).accounts).toEqual([]);
});

test("showing only one account changes nothing with a single or an unknown account", () => {
  expect(soloSummaryAccount(DEFAULT_NAV, "a1", accounts.slice(0, 1))).toBe(DEFAULT_NAV);
  expect(soloSummaryAccount(DEFAULT_NAV, "u1", accounts.slice(0, 3))).toBe(DEFAULT_NAV);
});

test("changing the currency starts the selection over", () => {
  const currencies = [{ currency: "EUR", count: 9 }, { currency: "USD", count: 2 }];
  expect(chooseCurrency({ period: 2025, currency: "", accounts: ["a1"] }, "USD", currencies)).toEqual({ period: 2025, currency: "USD", accounts: [] });
  expect(chooseCurrency({ period: 2025, currency: "USD", accounts: ["u1"] }, "EUR", currencies).accounts).toEqual([]);
});

test("the period of an Account page: 2m by default, 12m, or a year; anything else is the default", () => {
  expect(parseAccountPeriod("")).toBe("short");
  expect(parseAccountPeriod("?period=2m")).toBe("short");
  expect(parseAccountPeriod("?period=12m")).toBe("rolling");
  expect(parseAccountPeriod("?period=2025")).toBe(2025);
  expect(parseAccountPeriod("?period=abc")).toBe("short");
  expect(parseAccountPeriod("?period=20255")).toBe("short");
  // The Summary keeps its own default: no parameter is the current year there.
  expect(parseSummaryNav("").period).toBeNull();
  expect(parseSummaryNav("?period=2m").period).toBeNull();
});

test("the address spells the period of an Account page; the default has no parameter", () => {
  expect(accountPeriodSearch("short")).toBe("");
  expect(accountPeriodSearch("rolling")).toBe("?period=12m");
  expect(accountPeriodSearch(2026)).toBe("?period=2026");
  for (const p of ["short", "rolling", 2024] as const) expect(parseAccountPeriod(accountPeriodSearch(p))).toBe(p);
});

test("the months of an Account period: this month and the next, the Summary's 12 months, or a calendar year", () => {
  expect(accountPeriodMonths("short", "2026-12-17")).toEqual(["2026-12", "2027-01"]);
  expect(accountPeriodMonths("short", "2026-03-31")).toEqual(["2026-03", "2026-04"]);
  expect(accountPeriodMonths("rolling", "2026-12-17")).toEqual(periodMonths("rolling", "2026-12-17"));
  expect(accountPeriodMonths(2025, "2026-12-17")).toEqual(periodMonths(2025, "2026-12-17"));
  expect(periodBounds(accountPeriodMonths("short", "2026-12-17"))).toEqual({ from: "2026-12-01", to: "2027-01-31" });
  expect(periodBounds(accountPeriodMonths("short", "2028-01-10"))).toEqual({ from: "2028-01-01", to: "2028-02-29" });
});

test("the Flow tab and its month are in the address; Balance and the whole period have no parameter", () => {
  expect(parseSummaryNav("?chart=flow")).toEqual({ period: null, currency: "", accounts: [], chart: "flow" });
  expect(parseSummaryNav("?chart=flow&flow=2026-03")).toEqual({ period: null, currency: "", accounts: [], chart: "flow", flow: "2026-03" });
  expect(summaryNavSearch({ ...DEFAULT_NAV, chart: "flow" })).toBe("?chart=flow");
  expect(summaryNavSearch({ ...DEFAULT_NAV, chart: "flow", flow: "2026-03" })).toBe("?chart=flow&flow=2026-03");
  const nav: SummaryNav = { period: 2025, currency: "USD", accounts: ["a1"], chart: "flow", flow: "2025-11" };
  expect(parseSummaryNav(summaryNavSearch(nav))).toEqual(nav);
});

test("an unknown chart or month is ignored; a month without the Flow tab is dropped", () => {
  for (const search of ["?chart=other", "?chart=", "?chart=Flow", "?flow=2026-03"]) expect(parseSummaryNav(search)).toEqual(DEFAULT_NAV);
  for (const flow of ["2026-13", "2026-00", "2026-3", "26-03", "abc", ""]) expect(parseSummaryNav(`?chart=flow&flow=${flow}`)).toEqual({ ...DEFAULT_NAV, chart: "flow" });
  expect(summaryNavSearch({ ...DEFAULT_NAV, flow: "2026-03" })).toBe("");
});

test("a month the period no longer holds goes back to the whole period", () => {
  const months = periodMonths(2026, "2026-06-01");
  const nav: SummaryNav = { period: 2026, currency: "", accounts: [], chart: "flow", flow: "2026-03" };
  expect(reconcileFlow(nav, months)).toBe(nav);
  expect(reconcileFlow({ ...nav, period: 2025 }, periodMonths(2025, "2026-06-01"))).toEqual({ period: 2025, currency: "", accounts: [], chart: "flow" });
  expect(reconcileFlow({ ...nav, period: "rolling" }, periodMonths("rolling", "2027-06-15"))).not.toHaveProperty("flow");
  const none: SummaryNav = { ...nav, flow: undefined };
  expect(reconcileFlow(none, months)).toBe(none);
});

test("the arrows of the month selector step through the period and stop at its ends", () => {
  const months = periodMonths(2026, "2026-06-01");
  expect(flowMonthSteps(null, months)).toEqual({ canPrevious: false, previous: null, canNext: true, next: "2026-01" });
  expect(flowMonthSteps("2026-01", months)).toEqual({ canPrevious: true, previous: null, canNext: true, next: "2026-02" });
  expect(flowMonthSteps("2026-05", months)).toEqual({ canPrevious: true, previous: "2026-04", canNext: true, next: "2026-06" });
  expect(flowMonthSteps("2026-12", months)).toEqual({ canPrevious: true, previous: "2026-11", canNext: false, next: null });
});

test("the icon of a month header opens the Flow tab on that month and keeps period, currency and accounts", () => {
  const balance: SummaryNav = { period: 2025, currency: "USD", accounts: ["a", "b"] };
  const shown = showMonthInFlow(balance, "2025-03");
  expect(shown).toEqual({ period: 2025, currency: "USD", accounts: ["a", "b"], chart: "flow", flow: "2025-03" });
  expect(summaryNavSearch(shown)).toBe("?period=2025&currency=USD&account=a&account=b&chart=flow&flow=2025-03");
  // From the Flow tab, on another month or the whole period: the same result.
  expect(showMonthInFlow({ ...balance, chart: "flow", flow: "2025-07" }, "2025-03")).toEqual(shown);
  expect(showMonthInFlow({ ...balance, chart: "flow" }, "2025-03")).toEqual(shown);
  expect(showMonthInFlow(DEFAULT_NAV, "2026-01")).toEqual({ period: null, currency: "", accounts: [], chart: "flow", flow: "2026-01" });
});
