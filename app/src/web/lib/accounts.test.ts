import { describe, expect, test } from "bun:test";
import { sortAccounts, type Account } from "./accounts";

const acc = (name: string, currency: string, openingBalance: number): Account => ({ id: name, name, color: "blue", currency, openingBalance });

describe("accounts home logic", () => {
  test("sorted alphabetically, case and accents ignored, input untouched", () => {
    const input = [acc("épargne", "EUR", 0), acc("Zeta", "EUR", 0), acc("courant", "EUR", 0), acc("Alpha", "EUR", 0)];
    expect(sortAccounts(input).map((a) => a.name)).toEqual(["Alpha", "courant", "épargne", "Zeta"]);
    expect(input[0].name).toBe("épargne");
  });
});
