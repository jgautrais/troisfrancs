import type { Locale } from "./format";

const at = (day: string) => new Date(`${day}T12:00:00Z`);

/** `mardi 1 décembre`, `Tuesday, 1 December`: the header of a day. The language is the app's, not the browser's. */
export function formatDayLong(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(at(day));
}

/** `01/12/2026`: day, month and year in that order, two digits for day and month, as a row shows it. */
export function formatDayShort(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(at(day));
}
