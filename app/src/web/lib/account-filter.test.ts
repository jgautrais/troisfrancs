import { describe, expect, test } from "bun:test";
import { DEFAULT_VIEW, type View } from "./account-view";
import { accountFilterOptions, accountFilterTokens } from "./account-filter";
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
    expect(accountFilterOptions(view({ accounts: ["a2"] }), accounts, "Tous").filter((r) => r.checked).map((r) => r.value)).toEqual(["a2"]);
    expect(accountFilterOptions(view({}), accounts, "Tous").filter((r) => r.checked).map((r) => r.kind)).toEqual(["all"]);
  });

  test("typing finds an account by name, accents and case ignored, and drops `All`", () => {
    const rows = filterFacet(accountFilterOptions(view({}), accounts, "Tous"), "epar").rows;
    expect(rows.map((r) => r.value)).toEqual(["a3"]);
  });
});

describe("accountFilterTokens", () => {
  test("none for all accounts; an unknown one gives no token", () => {
    expect(accountFilterTokens(view({}), accounts)).toEqual([]);
    expect(accountFilterTokens(view({ accounts: ["zz"] }), accounts)).toEqual([]);
  });
  test("each chosen account with its colour, in the order chosen", () => {
    expect(accountFilterTokens(view({ accounts: ["a2"] }), accounts)).toEqual([{ id: "a2", label: "Livret", swatch: "teal" }]);
    expect(accountFilterTokens(view({ accounts: ["a2", "a1"] }), accounts).map((t) => t.id)).toEqual(["a2", "a1"]);
  });
  test("several chosen accounts are all checked, `All` is not", () => {
    const rows = accountFilterOptions(view({ accounts: ["a1", "a2"] }), accounts, "Tous");
    expect(rows.filter((r) => r.checked).map((r) => r.value)).toEqual(["a1", "a2"]);
  });
});
