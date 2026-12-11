import type { Locale } from "./format";

const at = (day: string) => new Date(`${day}T12:00:00Z`);

/**
 * `mardi 1 décembre`, `Tuesday, 1 December`: the header of a day. The language is the app's, not the browser's.
 * Given `today`, the year is added (`vendredi 24 décembre 2027`) when the day is not in the current year.
 */
export function formatDayLong(day: string, locale: Locale, today?: string): string {
  const year = today !== undefined && day.slice(0, 4) !== today.slice(0, 4);
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, { weekday: "long", day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(at(day));
}

/** `01/12/2026`: day, month and year in that order, two digits for day and month, as a row shows it. */
export function formatDayShort(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(at(day));
}

/** `1 décembre 2026`: the long date with its year, whatever the current year, short enough for a table column (the next date of a recurrence). */
export function formatDayLongYear(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(at(day));
}
