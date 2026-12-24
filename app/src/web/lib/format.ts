import { intlLocale } from "./date-picker";

export type Locale = "en" | "fr";

// Money lives in src/shared/money.ts: integers in minor units, parsing, bounds, screen-reader text.
export { formatAmount } from "../../shared/money";

export function formatDate(value: Date | string, locale: Locale): string {
  const date = typeof value === "string" ? new Date(`${value}T12:00:00Z`) : value;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

/** `24/12/2026 11:00`: an instant in figures, day first, in the time zone of the device unless one is given. */
export function formatDateTime(value: string, locale: Locale, timeZone?: string): string {
  const at = new Date(value);
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(intlLocale(locale), { ...options, timeZone }).format(at);
  return `${format({ day: "2-digit", month: "2-digit", year: "numeric" })} ${format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
}
