import { addDays, isValidDay } from "../../shared/day";
import type { Locale } from "./format";

/** One cell of the month grid: the ISO day, its number, and whether it belongs to the month shown. */
export interface GridDay {
  iso: string;
  day: number;
  inMonth: boolean;
}

const parts = (iso: string) => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)), day: Number(iso.slice(8, 10)) });
const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const make = (year: number, month: number, day: number) => `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/** 0 = Monday … 6 = Sunday. */
const weekdayOf = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;

/** The first day of the month holding `iso`. */
export const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;

/** The day `count` months away, its day number kept or cut to the end of a shorter month (31 March, one month back: 28 February). */
export function addMonths(iso: string, count: number): string {
  const { year, month, day } = parts(iso);
  const index = year * 12 + (month - 1) + count;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return make(y, m, Math.min(day, daysIn(y, m)));
}

/** The six weeks of a month, Monday first, neighbouring months filling the first and last week. Six rows always, so the panel keeps its height. */
export function monthGrid(year: number, month: number): GridDay[][] {
  const first = make(year, month, 1);
  const from = addDays(first, -weekdayOf(first));
  const weeks: GridDay[][] = [];
  for (let w = 0; w < 6; w++) {
    weeks.push(
      Array.from({ length: 7 }, (_, d) => {
        const iso = addDays(from, w * 7 + d);
        return { iso, day: Number(iso.slice(8, 10)), inMonth: iso.slice(0, 7) === first.slice(0, 7) };
      }),
    );
  }
  return weeks;
}

/** A day outside the optional bounds (both included) cannot be chosen. */
export function isDisabled(iso: string, min?: string, max?: string): boolean {
  return (!!min && iso < min) || (!!max && iso > max);
}

/** The day brought back inside the optional bounds. */
export function clampDay(iso: string, min?: string, max?: string): string {
  if (min && isValidDay(min) && iso < min) return min;
  if (max && isValidDay(max) && iso > max) return max;
  return iso;
}

/**
 * Where a key moves the focused day (WAI-ARIA "Date picker dialog"): arrows by day and week, Home and End to the ends of
 * the week (Monday, Sunday), PageUp and PageDown by month, with Shift by year. The result stays inside the bounds;
 * `undefined` for any other key.
 */
export function moveDay(iso: string, key: string, shift: boolean, min?: string, max?: string): string | undefined {
  let next: string;
  switch (key) {
    case "ArrowLeft": next = addDays(iso, -1); break;
    case "ArrowRight": next = addDays(iso, 1); break;
    case "ArrowUp": next = addDays(iso, -7); break;
    case "ArrowDown": next = addDays(iso, 7); break;
    case "Home": next = addDays(iso, -weekdayOf(iso)); break;
    case "End": next = addDays(iso, 6 - weekdayOf(iso)); break;
    case "PageUp": next = addMonths(iso, shift ? -12 : -1); break;
    case "PageDown": next = addMonths(iso, shift ? 12 : 1); break;
    default: return undefined;
  }
  return clampDay(next, min, max);
}

export const intlLocale = (locale: Locale) => (locale === "en" ? "en-GB" : locale);

/** Monday to Sunday: the short name shown in the header and the long name said by a screen reader. */
export function weekdayNames(locale: Locale): { short: string; long: string }[] {
  const short = new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" });
  const long = new Intl.DateTimeFormat(intlLocale(locale), { weekday: "long", timeZone: "UTC" });
  // 2026-12-07 is a Monday.
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 11, 7 + i, 12));
    return { short: short.format(d).replace(/\.$/, ""), long: long.format(d) };
  });
}

/** `décembre 2026`: the title of the month shown. */
export function monthTitle(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

/** `mardi 1 décembre 2026`: the spoken name of a day. */
export function dayName(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}
