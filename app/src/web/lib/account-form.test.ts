import { describe, expect, test } from "bun:test";
import {
  accountConfirmationMatches,
  accountErrorKey,
  accountPayload,
  defaultCurrency,
  firstUnusedAccountSwatch,
  newAccountFields,
  validateAccountForm,
  validateAccountName,
} from "./account-form";

const acc = (id: string, name: string, color = "blue") => ({ id, name, color });
const many = (n: number) => Array.from({ length: n }, (_, i) => acc(`id${i}`, `Account ${i}`));

describe("account name", () => {
  test("empty or blank is refused", () => {
    expect(validateAccountName("", [])).toBe("account_error_empty");
    expect(validateAccountName("   ", [])).toBe("account_error_empty");
  });
  test("40 characters pass, 41 do not", () => {
    expect(validateAccountName("a".repeat(40), [])).toBeNull();
    expect(validateAccountName("a".repeat(41), [])).toBe("account_error_too_long");
  });
  test("a duplicate is refused whatever the case, except for the account itself", () => {
    const list = [acc("1", "Courant")];
    expect(validateAccountName("COURANT", list)).toBe("account_error_taken");
    expect(validateAccountName(" courant ", list)).toBe("account_error_taken");
    expect(validateAccountName("COURANT", list, "1")).toBeNull();
    expect(validateAccountName("Épargne", list, "1")).toBeNull();
  });
});

describe("account form", () => {
  const ok = { name: "Courant", color: "blue", currency: "EUR", openingBalance: 0 };
  test("a valid form passes", () => expect(validateAccountForm(ok, [])).toBeNull());
  test("the opening balance cannot be empty, zero and negatives are fine", () => {
    expect(validateAccountForm({ ...ok, openingBalance: null }, [])).toBe("account_error_balance_empty");
    expect(validateAccountForm({ ...ok, openingBalance: -123456 }, [])).toBeNull();
  });
  test("the 51st account is refused, the 50th accepted; editing is never limited", () => {
    expect(validateAccountForm(ok, many(49))).toBeNull();
    expect(validateAccountForm(ok, many(50))).toBe("account_error_limit");
    expect(validateAccountForm({ ...ok, name: "Account 3" }, many(50), "id3")).toBeNull();
  });
  test("the payload trims the name and keeps integers", () => {
    expect(accountPayload({ ...ok, name: "  Courant ", openingBalance: -123456 })).toEqual({
      name: "Courant",
      color: "blue",
      currency: "EUR",
      openingBalance: -123456,
    });
  });
});

describe("defaults", () => {
  test("first swatch not used in the workspace, the first one when all are", () => {
    expect(firstUnusedAccountSwatch([])).toBe("blue");
    expect(firstUnusedAccountSwatch([{ color: "blue" }, { color: "ochre" }])).toBe("teal");
    expect(firstUnusedAccountSwatch(["blue", "teal", "ochre", "plum", "violet", "olive", "brick", "slate"].map((color) => ({ color })))).toBe("blue");
  });
  test("currency: the last created one, else EUR", () => {
    expect(defaultCurrency("JPY")).toBe("JPY");
    expect(defaultCurrency(null)).toBe("EUR");
    expect(defaultCurrency(undefined)).toBe("EUR");
  });
});

describe("deletion", () => {
  test("the typed name must match, spaces around and case ignored", () => {
    expect(accountConfirmationMatches("Courant", "Courant")).toBe(true);
    expect(accountConfirmationMatches("  Courant ", "Courant")).toBe(true);
    expect(accountConfirmationMatches("courant", "Courant")).toBe(true);
    expect(accountConfirmationMatches("Cour", "Courant")).toBe(false);
    expect(accountConfirmationMatches("", "Courant")).toBe(false);
  });
  test("server codes map to messages", () => {
    expect(accountErrorKey("limit_reached")).toBe("account_error_limit");
    expect(accountErrorKey("name_taken")).toBe("account_error_taken");
    expect(accountErrorKey("name_mismatch")).toBe("account_error_mismatch");
    expect(accountErrorKey("invalid_name")).toBe("account_error_name_invalid");
    expect(accountErrorKey("invalid_currency")).toBe("account_error_currency_invalid");
    expect(accountErrorKey("invalid_color")).toBe("account_error_color_invalid");
    expect(accountErrorKey("currency_locked")).toBe("account_error_currency_locked");
    expect(accountErrorKey("boom")).toBe("error_generic");
  });
});

describe("newAccountFields", () => {
  test("first free colour, the last currency used, opening balance 0", () => {
    expect(newAccountFields("Main", [], null)).toEqual({ name: "Main", color: "blue", currency: "EUR", openingBalance: 0 });
    expect(newAccountFields("Main", [{ color: "blue" }], "CHF")).toEqual({ name: "Main", color: "teal", currency: "CHF", openingBalance: 0 });
    expect(newAccountFields("Main", [{ color: "blue" }, { color: "teal" }], undefined).currency).toBe("EUR");
  });
});
