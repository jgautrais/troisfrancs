import { describe, expect, test } from "bun:test";
import { DEFAULT_VIEW, type View } from "./account-view";
import { accountFilterOptions, accountFilterToken } from "./account-filter";
import { filterFacet } from "./facet";

const accounts = [
  { id: "a1", name: "Courant", color: "blue", currency: "EUR" },
  { id: "a2", name: "Livret", color: "teal", currency: "EUR" },
  { id: "a3", name: "Épargne US", color: "rose", currency: "USD" },
];
const view = (change: Partial<View>): View => ({ ...DEFAULT_VIEW, ...change });

describe("accountFilterOptions", () => {
  test("`All accounts` first, then the accounts with their colour", () => {
    const rows = accountFilterOptions(view({}), accounts, "Tous les comptes");
    expect(rows.map((r) => [r.kind, r.label, r.swatch, r.value])).toEqual([
      ["all", "Tous les comptes", undefined, ""],
      ["value", "Courant", "blue", "a1"],
      ["value", "Livret", "teal", "a2"],
      ["value", "Épargne US", "rose", "a3"],
    ]);
  });

  test("only the accounts of the chosen currency are offered", () => {
    const rows = accountFilterOptions(view({ currency: "USD" }), accounts, "Tous");
    expect(rows.map((r) => r.value)).toEqual(["", "a3"]);
  });

  test("the chosen account is checked; `All` is checked without one", () => {
    expect(accountFilterOptions(view({ account: "a2" }), accounts, "Tous").filter((r) => r.checked).map((r) => r.value)).toEqual(["a2"]);
    expect(accountFilterOptions(view({}), accounts, "Tous").filter((r) => r.checked).map((r) => r.kind)).toEqual(["all"]);
  });

  test("typing finds an account by name, accents and case ignored, and drops `All`", () => {
    const rows = filterFacet(accountFilterOptions(view({}), accounts, "Tous"), "epar").rows;
    expect(rows.map((r) => r.value)).toEqual(["a3"]);
  });
});

describe("accountFilterToken", () => {
  test("null for all accounts or an unknown one", () => {
    expect(accountFilterToken(view({}), accounts)).toBeNull();
    expect(accountFilterToken(view({ account: "zz" }), accounts)).toBeNull();
  });
  test("the account and its colour", () => {
    expect(accountFilterToken(view({ account: "a2" }), accounts)).toEqual({ label: "Livret", swatch: "teal" });
  });
});
