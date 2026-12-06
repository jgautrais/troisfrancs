import { describe, expect, test } from "bun:test";
import type { Account } from "./accounts";
import { highlight, searchAccounts } from "./account-picker";

const acc = (name: string, currency = "EUR"): Account => ({ id: name, name, color: "slate", currency, openingBalance: 0 });
const list = [acc("Épargne"), acc("Compte courant"), acc("Carte Visa"), acc("Voyage", "USD"), acc("Ecoles")];
const names = (q: string) => searchAccounts(list, q).map((a) => a.name);

describe("searchAccounts", () => {
  test("an empty or blank query keeps every account in order", () => {
    expect(names("")).toEqual(list.map((a) => a.name));
    expect(names("   ")).toEqual(list.map((a) => a.name));
  });

  test("ignores case and accents, names starting with the query first", () => {
    expect(names("EPA")).toEqual(["Épargne"]);
    expect(names("e")).toEqual(["Épargne", "Ecoles", "Compte courant", "Carte Visa", "Voyage"]);
    expect(names("cou")).toEqual(["Compte courant"]);
  });

  test("a currency code finds the account after the name matches", () => {
    expect(names("usd")).toEqual(["Voyage"]);
  });

  test("nothing matches", () => {
    expect(names("zzz")).toEqual([]);
  });
});

describe("highlight", () => {
  test("marks the match through accents", () => {
    expect(highlight("Épargne", "epar")).toEqual([{ text: "Épar", match: true }, { text: "gne", match: false }]);
  });
});
