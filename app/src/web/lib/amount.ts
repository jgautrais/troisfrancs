import { formatAmount, formatAmountSpoken, type MoneyLocale } from "../../shared/money";

export type AmountTone = "neg" | "pos" | "zero";

/** What the display component shows: text, the spoken form for screen readers, and the colour tone. */
export function amountView(minor: number, currency: string, locale: MoneyLocale): { text: string; spoken: string; tone: AmountTone } {
  return {
    text: formatAmount(minor, locale, currency),
    spoken: formatAmountSpoken(minor, locale, currency),
    tone: minor < 0 ? "neg" : minor > 0 ? "pos" : "zero",
  };
}
