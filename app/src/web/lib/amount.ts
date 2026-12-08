import { formatAmount, formatAmountSpoken, type MoneyLocale } from "../../shared/money";

export type AmountTone = "neg" | "pos" | "zero" | "neutral";

/** What the display component shows: text, the spoken form for screen readers, and the colour tone. `neutral`: absolute value, tone "neutral". */
export function amountView(minor: number, currency: string, locale: MoneyLocale, { neutral = false }: { neutral?: boolean } = {}): { text: string; spoken: string; tone: AmountTone } {
  // A transfer between two accounts shown as one row is neither income nor expense: no sign, no colour of either.
  if (neutral) return { text: formatAmount(Math.abs(minor), locale, currency), spoken: formatAmountSpoken(Math.abs(minor), locale, currency), tone: "neutral" };
  return {
    text: formatAmount(minor, locale, currency),
    spoken: formatAmountSpoken(minor, locale, currency),
    tone: minor < 0 ? "neg" : minor > 0 ? "pos" : "zero",
  };
}
