import { describe, expect, test } from "bun:test";
import { amountView } from "./amount";
import { accountBalance, sortAccounts, totalsByCurrency, type Account } from "./accounts";

const acc = (name: string, currency: string, openingBalance: number): Account => ({ id: name, name, color: "blue", currency, openingBalance });

describe("accounts home logic", () => {
  test("sorted alphabetically, case and accents ignored, input untouched", () => {
    const input = [acc("épargne", "EUR", 0), acc("Zeta", "EUR", 0), acc("courant", "EUR", 0), acc("Alpha", "EUR", 0)];
    expect(sortAccounts(input).map((a) => a.name)).toEqual(["Alpha", "courant", "épargne", "Zeta"]);
    expect(input[0].name).toBe("épargne");
  });

  test("without operations the balance is the opening balance", () => {
    expect(accountBalance(acc("a", "EUR", -1250))).toBe(-1250);
  });

  test("one total per currency, in code order, never mixed", () => {
    const totals = totalsByCurrency([acc("a", "USD", 1000), acc("b", "EUR", 500), acc("c", "EUR", -200), acc("d", "JPY", 7)]);
    expect(totals).toEqual([
      { currency: "EUR", total: 300 },
      { currency: "JPY", total: 7 },
      { currency: "USD", total: 1000 },
    ]);
  });

  test("totals may exceed the input bound and stay displayable", () => {
    const [total] = totalsByCurrency([acc("a", "EUR", 9e11), acc("b", "EUR", 9e11)]);
    expect(Number.isSafeInteger(total.total)).toBe(true);
    expect(() => amountView(total.total, "EUR", "en")).not.toThrow();
  });

  test("no account, no total", () => {
    expect(totalsByCurrency([])).toEqual([]);
  });
});
