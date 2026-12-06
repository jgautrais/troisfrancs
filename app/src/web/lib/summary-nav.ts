/**
 * The period and currency of the Summary, and their spelling in the address of the home page
 * (`?period=12m|<year>&currency=USD`, only what differs from the default). The address is the single source:
 * reloading, sharing or going back gives the same view.
 */
import { monthsOfYear } from "./summary-table";
import { endOfMonth } from "./dashboard";

/** `null`: the current calendar year (the default); "rolling": the 12 months ending with the current one; a number: that year. */
export type Period = null | "rolling" | number;

export interface SummaryNav {
  period: Period;
  /** "" (the default: the currency with the most operations) or a currency code. */
  currency: string;
}

export interface SummaryFacets {
  years: number[];
  currencies: { currency: string; count: number }[];
}

export const DEFAULT_NAV: SummaryNav = { period: null, currency: "" };

const ROLLING = "12m";

export function parseSummaryNav(search: string): SummaryNav {
  const params = new URLSearchParams(search);
  const period = params.get("period") ?? "";
  const currency = params.get("currency") ?? "";
  return {
    period: period === ROLLING ? "rolling" : /^\d{4}$/.test(period) ? Number(period) : null,
    currency: /^[A-Z]{3}$/.test(currency) ? currency : "",
  };
}

export function summaryNavSearch(nav: SummaryNav): string {
  const params = new URLSearchParams();
  if (nav.period !== null) params.set("period", nav.period === "rolling" ? ROLLING : String(nav.period));
  if (nav.currency !== "") params.set("currency", nav.currency);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** The years the selector offers, most recent first: this year, past years with operations, next year if it has some. */
export function offeredYears(years: readonly number[], currentYear: number): number[] {
  const set = new Set(years.filter((y) => y < currentYear || y === currentYear + 1));
  set.add(currentYear);
  return [...set].sort((a, b) => b - a);
}

/** The twelve months ("YYYY-MM") of a period; `today` comes from the browser. */
export function periodMonths(period: Period, today: string): string[] {
  if (period === "rolling") {
    const year = Number(today.slice(0, 4));
    const month = Number(today.slice(5, 7));
    const all = [...monthsOfYear(year - 1), ...monthsOfYear(year)];
    return all.slice(month, month + 12);
  }
  return monthsOfYear(period ?? Number(today.slice(0, 4)));
}

/** The first and last day covered by consecutive months. */
export function periodBounds(months: readonly string[]): { from: string; to: string } {
  return { from: `${months[0]}-01`, to: endOfMonth(`${months[months.length - 1]}-01`) };
}

/** The currency with the most operations (the API sorts them): the default of the table. */
export const defaultCurrencyOf = (currencies: SummaryFacets["currencies"]): string | null => currencies[0]?.currency ?? null;

/** Values the workspace cannot honour fall back to the default; the default currency has no address of its own. */
export function reconcileNav(nav: SummaryNav, facets: SummaryFacets, currentYear: number): SummaryNav {
  const period = typeof nav.period === "number" && !offeredYears(facets.years, currentYear).includes(nav.period) ? null : nav.period;
  const known = facets.currencies.some((c) => c.currency === nav.currency);
  const currency = known && nav.currency !== defaultCurrencyOf(facets.currencies) ? nav.currency : "";
  return { period, currency };
}

/** A currency chosen in the selector: the default one is spelled by the absence of the parameter. */
export function chooseCurrency(nav: SummaryNav, currency: string, currencies: SummaryFacets["currencies"]): SummaryNav {
  return { ...nav, currency: currency === defaultCurrencyOf(currencies) ? "" : currency };
}
