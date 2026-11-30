import { knownCurrencies } from "../../shared/currency";
import type { Locale } from "./format";

export type CurrencyOption = { code: string; name: string };

/** Offered first, in this order. */
export const HEAD_CURRENCIES = ["EUR", "USD", "GBP", "CHF", "CAD", "JPY"] as const;

/** Head currencies, then every other ISO 4217 code the runtime knows, each with its localized name. */
export function currencyOptions(locale: Locale): CurrencyOption[] {
  const names = new Intl.DisplayNames(locale, { type: "currency" });
  const known = knownCurrencies();
  const head = HEAD_CURRENCIES.filter((c) => known.includes(c));
  const rest = known.filter((c) => !head.includes(c as (typeof HEAD_CURRENCIES)[number]));
  return [...head, ...rest].map((code) => ({ code, name: names.of(code) ?? code }));
}

const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Options whose code or name contains the query (accents and case ignored); codes starting with it come first. */
export function filterCurrencies(options: CurrencyOption[], query: string): CurrencyOption[] {
  const q = fold(query);
  if (!q) return options;
  const hits = options.filter((o) => fold(o.code).includes(q) || fold(o.name).includes(q));
  const rank = (o: CurrencyOption) => (fold(o.code).startsWith(q) ? 0 : 1);
  return hits
    .map((o, i) => [o, i] as const)
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
    .map(([o]) => o);
}
