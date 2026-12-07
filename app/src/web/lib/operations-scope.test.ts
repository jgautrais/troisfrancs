import { describe, expect, test } from "bun:test";
import { DEFAULT_VIEW } from "./account-view";
import { accountChoices, defaultNewAccountId, toggleAccount, clearAccounts, chooseCurrency, currenciesOf, reconcileScopeFilters } from "./operations-scope";

const accounts = [
  { id: "a1", name: "Courant", currency: "EUR" },
  { id: "a2", name: "Livret", currency: "EUR" },
  { id: "a3", name: "Dollars", currency: "USD" },
];

describe("currenciesOf", () => {
  test("the distinct currencies of the accounts, alphabetical", () => {
    expect(currenciesOf(accounts)).toEqual(["EUR", "USD"]);
    expect(currenciesOf(accounts.slice(0, 2))).toEqual(["EUR"]);
    expect(currenciesOf([])).toEqual([]);
  });
});

describe("reconcileScopeFilters", () => {
  test("an account or a currency the portfolio does not have goes, silently", () => {
    const view = { ...DEFAULT_VIEW, accounts: ["gone"], currency: "JPY", page: 2 };
    expect(reconcileScopeFilters(view, accounts)).toEqual({ ...DEFAULT_VIEW, page: 2 });
    expect(reconcileScopeFilters({ ...DEFAULT_VIEW, accounts: ["gone"] }, accounts)).toEqual(DEFAULT_VIEW);
  });
  test("known values are kept, and the same view comes back (no needless update)", () => {
    const view = { ...DEFAULT_VIEW, accounts: ["a3"], currency: "USD" };
    expect(reconcileScopeFilters(view, accounts)).toBe(view);
    expect(reconcileScopeFilters(DEFAULT_VIEW, accounts)).toBe(DEFAULT_VIEW);
  });
  test("the currency goes when every account shares it: no selector offers it, so it could never be removed", () => {
    const eur = accounts.slice(0, 2);
    expect(reconcileScopeFilters({ ...DEFAULT_VIEW, currency: "EUR", page: 2 }, eur)).toEqual({ ...DEFAULT_VIEW, page: 2 });
    expect(reconcileScopeFilters({ ...DEFAULT_VIEW, currency: "EUR", accounts: ["a1"] }, eur)).toEqual({ ...DEFAULT_VIEW, accounts: ["a1"] });
  });
  test("an account of another currency than the chosen one is dropped", () => {
    expect(reconcileScopeFilters({ ...DEFAULT_VIEW, accounts: ["a1"], currency: "USD" }, accounts)).toEqual({ ...DEFAULT_VIEW, currency: "USD" });
  });
});

describe("choosing", () => {
  test("a currency goes back to page 1 and drops an account of another currency", () => {
    expect(chooseCurrency({ ...DEFAULT_VIEW, page: 3, accounts: ["a1"] }, "USD", accounts)).toEqual({ ...DEFAULT_VIEW, currency: "USD" });
    expect(chooseCurrency({ ...DEFAULT_VIEW, accounts: ["a1"] }, "EUR", accounts)).toEqual({ ...DEFAULT_VIEW, currency: "EUR", accounts: ["a1"] });
    expect(chooseCurrency({ ...DEFAULT_VIEW, currency: "USD" }, "", accounts)).toEqual(DEFAULT_VIEW);
  });
  test("an account joins the selection and goes back to page 1; chosen again it leaves", () => {
    const one = toggleAccount({ ...DEFAULT_VIEW, page: 3 }, "a2");
    expect(one).toEqual({ ...DEFAULT_VIEW, accounts: ["a2"] });
    const two = toggleAccount(one, "a1");
    expect(two.accounts).toEqual(["a2", "a1"]);
    expect(toggleAccount(two, "a2").accounts).toEqual(["a1"]);
    expect(clearAccounts({ ...two, page: 4 })).toEqual(DEFAULT_VIEW);
  });
  test("a currency keeps the accounts of that currency and drops the others", () => {
    expect(chooseCurrency({ ...DEFAULT_VIEW, accounts: ["a1", "a3", "a2"] }, "EUR", accounts).accounts).toEqual(["a1", "a2"]);
  });
  test("a new operation starts on the first account of the selection", () => {
    expect(defaultNewAccountId({ ...DEFAULT_VIEW, accounts: ["a2", "a1"] }, accounts)).toBe("a2");
  });
  test("an address with several accounts keeps the known ones of the currency", () => {
    expect(reconcileScopeFilters({ ...DEFAULT_VIEW, accounts: ["a1", "gone", "a2"] }, accounts).accounts).toEqual(["a1", "a2"]);
  });
  test("the accounts offered are those of the chosen currency", () => {
    expect(accountChoices(DEFAULT_VIEW, accounts).map((a) => a.id)).toEqual(["a1", "a2", "a3"]);
    expect(accountChoices({ ...DEFAULT_VIEW, currency: "USD" }, accounts).map((a) => a.id)).toEqual(["a3"]);
  });
});

describe("defaultNewAccountId", () => {
  test("the account filtered on, else the first account of the chosen currency, else the first", () => {
    expect(defaultNewAccountId({ ...DEFAULT_VIEW, accounts: ["a2"] }, accounts)).toBe("a2");
    expect(defaultNewAccountId({ ...DEFAULT_VIEW, currency: "USD" }, accounts)).toBe("a3");
    expect(defaultNewAccountId(DEFAULT_VIEW, accounts)).toBe("a1");
    expect(defaultNewAccountId(DEFAULT_VIEW, [])).toBe("");
  });
});
