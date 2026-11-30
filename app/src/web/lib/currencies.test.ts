import { expect, test } from "bun:test";
import { currencyOptions, filterCurrencies, HEAD_CURRENCIES } from "./currencies";

const codes = (l: { code: string }[]) => l.map((c) => c.code);

test("the six head currencies come first, in order", () => {
  expect(codes(currencyOptions("en")).slice(0, 6)).toEqual(["EUR", "USD", "GBP", "CHF", "CAD", "JPY"]);
  expect([...HEAD_CURRENCIES]).toEqual(["EUR", "USD", "GBP", "CHF", "CAD", "JPY"]);
});

test("the rest follows without duplicates, only well-formed codes", () => {
  const all = codes(currencyOptions("en"));
  expect(new Set(all).size).toBe(all.length);
  expect(all.length).toBeGreaterThan(100);
  for (const c of all) expect(c).toMatch(/^[A-Z]{3}$/);
  const supported = Intl.supportedValuesOf("currency");
  for (const c of all) expect(supported).toContain(c);
});

test("names are localized", () => {
  const byCode = (l: string) => Object.fromEntries(currencyOptions(l as "en").map((c) => [c.code, c.name]));
  expect(byCode("en").USD).toBe("US Dollar");
  expect(byCode("fr").USD).toBe("dollar des États-Unis");
});

test("filter by code, case insensitive", () => {
  const r = filterCurrencies(currencyOptions("en"), "usd");
  expect(codes(r)).toContain("USD");
  expect(codes(r)[0]).toBe("USD");
});

test("filter by localized name, accents ignored", () => {
  const fr = filterCurrencies(currencyOptions("fr"), "dollar");
  expect(codes(fr)).toContain("USD");
  expect(codes(fr)).toContain("CAD");
  expect(codes(fr)).not.toContain("EUR");
  expect(codes(filterCurrencies(currencyOptions("fr"), "etats-unis"))).toContain("USD");
});

test("empty query keeps everything, no match gives an empty list", () => {
  const all = currencyOptions("en");
  expect(filterCurrencies(all, "  ")).toEqual(all);
  expect(filterCurrencies(all, "zzzzzz")).toEqual([]);
});
