export type Locale = "en" | "fr";

// Money lives in src/shared/money.ts: integers in minor units, parsing, bounds, screen-reader text.
export { formatAmount } from "../../shared/money";

export function formatDate(value: Date | string, locale: Locale): string {
  const date = typeof value === "string" ? new Date(`${value}T12:00:00Z`) : value;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}
