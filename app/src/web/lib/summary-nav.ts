/**
 * The period, currency and accounts of the Summary, and their spelling in the address of the home page
 * (`?period=12m|<year>&currency=USD&account=<id>&account=<id>`, only what differs from the default). The address is the single source:
 * reloading, sharing or going back gives the same view.
 */
import { monthsOfYear } from "./summary-table";
import { endOfMonth } from "./dashboard";
import { parseAccounts } from "./account-view";

/** `null`: the current calendar year (the default); "rolling": the 12 months ending with the current one; a number: that year. */
export type Period = null | "rolling" | number;

export interface SummaryNav {
  period: Period;
  /** "" (the default: the currency with the most operations) or a currency code. */
  currency: string;
  /** Ids of the accounts counted, all of the displayed currency when empty (it has no address of its own). */
  accounts: string[];
  /** The chart under the pickers: absent is the Balance chart (the default), "flow" the Money flow chart. */
  chart?: "flow";
  /** The month ("YYYY-MM") the Money flow chart is restricted to; absent: the whole period. Only with `chart: "flow"`. */
  flow?: string;
}

export interface SummaryFacets {
  years: number[];
  currencies: { currency: string; count: number }[];
}

export const DEFAULT_NAV: SummaryNav = { period: null, currency: "", accounts: [] };

const ROLLING = "12m";

export function parseSummaryNav(search: string): SummaryNav {
  const params = new URLSearchParams(search);
  const period = params.get("period") ?? "";
  const currency = params.get("currency") ?? "";
  const nav: SummaryNav = {
    period: period === ROLLING ? "rolling" : /^\d{4}$/.test(period) ? Number(period) : null,
    currency: /^[A-Z]{3}$/.test(currency) ? currency : "",
    accounts: parseAccounts(params),
  };
  if (params.get("chart") === "flow") {
    nav.chart = "flow";
    const flow = params.get("flow") ?? "";
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(flow)) nav.flow = flow;
  }
  return nav;
}

export function summaryNavSearch(nav: SummaryNav): string {
  const params = new URLSearchParams();
  if (nav.period !== null) params.set("period", nav.period === "rolling" ? ROLLING : String(nav.period));
  if (nav.currency !== "") params.set("currency", nav.currency);
  for (const id of nav.accounts) params.append("account", id);
  if (nav.chart === "flow") {
    params.set("chart", "flow");
    if (nav.flow) params.set("flow", nav.flow);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * The years the selector offers, most recent first: this year, past years with operations, next year if it has some.
 * While recurrences go on past their horizon (`recurring`), any later year with operations too: its months say how far they are computed.
 */
export function offeredYears(years: readonly number[], currentYear: number, recurring = false): number[] {
  const set = new Set(years.filter((y) => y < currentYear || y === currentYear + 1 || (recurring && y > currentYear)));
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

/** The month of the Money flow chart must belong to the period: otherwise the chart goes back to the whole period (and the address loses `flow`). */
export function reconcileFlow(nav: SummaryNav, months: readonly string[]): SummaryNav {
  if (nav.flow === undefined || months.includes(nav.flow)) return nav;
  const { flow: _gone, ...rest } = nav;
  return rest;
}

/** The icon of a month header of the table: the Money flow chart of that month, the period, Currency and Accounts kept. The month belongs to the period (it comes from its columns). */
export function showMonthInFlow(nav: SummaryNav, month: string): SummaryNav {
  return { ...nav, chart: "flow", flow: month };
}

/** The targets of the arrows of the month selector (a month, or null for the whole period) and whether each is enabled. */
export function flowMonthSteps(flow: string | null | undefined, months: readonly string[]): { canPrevious: boolean; previous: string | null; canNext: boolean; next: string | null } {
  const at = flow ? months.indexOf(flow) : -1;
  const next = at + 1 < months.length ? (months[at + 1] ?? null) : null;
  return { canPrevious: at >= 0, previous: at > 0 ? months[at - 1]! : null, canNext: next !== null, next };
}

/** The first and last day covered by consecutive months. */
export function periodBounds(months: readonly string[]): { from: string; to: string } {
  return { from: `${months[0]}-01`, to: endOfMonth(`${months[months.length - 1]}-01`) };
}

/** The currency with the most operations (the API sorts them): the default of the table. */
export const defaultCurrencyOf = (currencies: SummaryFacets["currencies"]): string | null => currencies[0]?.currency ?? null;

/** Values the workspace cannot honour fall back to the default; the default currency has no address of its own. */
export function reconcileNav(nav: SummaryNav, facets: SummaryFacets & { recurrenceHorizon?: string | null }, currentYear: number): SummaryNav {
  const period = typeof nav.period === "number" && !offeredYears(facets.years, currentYear, !!facets.recurrenceHorizon).includes(nav.period) ? null : nav.period;
  const known = facets.currencies.some((c) => c.currency === nav.currency);
  const currency = known && nav.currency !== defaultCurrencyOf(facets.currencies) ? nav.currency : "";
  return { ...nav, period, currency };
}

interface AccountRef {
  id: string;
  currency: string;
}

/**
 * The selection the workspace can honour: known accounts only (of `currency` once the answer told which one is shown),
 * and none at all when it holds every account of that currency (the same figures, without a parameter).
 */
export function reconcileAccounts(nav: SummaryNav, accounts: readonly AccountRef[], currency: string | null): SummaryNav {
  const offered = currency === null ? accounts : accounts.filter((a) => a.currency === currency);
  const chosen = nav.accounts.filter((id) => offered.some((a) => a.id === id));
  const all = currency !== null && chosen.length > 0 && offered.every((a) => chosen.includes(a.id));
  const kept = all ? [] : chosen;
  return kept.length === nav.accounts.length && !all ? nav : { ...nav, accounts: kept };
}

/** The accounts the Summary counts: the selection, or every offered account when there is none. */
export function shownAccountIds(nav: SummaryNav, offered: readonly AccountRef[]): string[] {
  return nav.accounts.length === 0 ? offered.map((a) => a.id) : offered.filter((a) => nav.accounts.includes(a.id)).map((a) => a.id);
}

/**
 * An account hidden or shown again from the legend of the chart. No selection means every account of the currency is shown, so hiding one
 * selects all the others; showing back the last hidden one is no selection again. The last account shown cannot be hidden: `nav` itself comes back.
 * `offered`: the accounts of the displayed currency.
 */
export function toggleSummaryAccount(nav: SummaryNav, id: string, offered: readonly AccountRef[]): SummaryNav {
  if (!offered.some((a) => a.id === id)) return nav;
  const shown = shownAccountIds(nav, offered);
  if (shown.includes(id) && shown.length <= 1) return nav;
  const chosen = shown.includes(id) ? shown.filter((x) => x !== id) : [...shown, id];
  return reconcileAccounts({ ...nav, accounts: offered.filter((a) => chosen.includes(a.id)).map((a) => a.id) }, offered, offered[0]!.currency);
}

/** Only this account selected; on the only one shown, no selection (all of them). `nav` itself comes back with a single or unknown account. */
export function soloSummaryAccount(nav: SummaryNav, id: string, offered: readonly AccountRef[]): SummaryNav {
  if (offered.length <= 1 || !offered.some((a) => a.id === id)) return nav;
  const shown = shownAccountIds(nav, offered);
  return { ...nav, accounts: shown.length === 1 && shown[0] === id ? [] : [id] };
}

/** A currency chosen in the selector: the default one is spelled by the absence of the parameter. The accounts chosen belong to the other currency: the selection starts over. */
export function chooseCurrency(nav: SummaryNav, currency: string, currencies: SummaryFacets["currencies"]): SummaryNav {
  return { ...nav, currency: currency === defaultCurrencyOf(currencies) ? "" : currency, accounts: [] };
}

/**
 * The period of the Balance chart of an Account page, in `?period=2m|12m|<year>`: the Summary's periods (`rolling`, a year) plus the
 * short view `short` (this month and the next), which is the default here. The Summary's own parsing is unchanged.
 */
export type AccountPeriod = "short" | "rolling" | number;

export function parseAccountPeriod(search: string): AccountPeriod {
  const period = new URLSearchParams(search).get("period") ?? "";
  return period === ROLLING ? "rolling" : /^\d{4}$/.test(period) ? Number(period) : "short";
}

export function accountPeriodSearch(period: AccountPeriod): string {
  return period === "short" ? "" : `?period=${period === "rolling" ? ROLLING : period}`;
}

/** The months ("YYYY-MM") of an Account period: `today`'s month and the next, or those of the Summary's period. */
export function accountPeriodMonths(period: AccountPeriod, today: string): string[] {
  if (period !== "short") return periodMonths(period, today);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const pad = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  return [pad(year, month), month === 12 ? pad(year + 1, 1) : pad(year, month + 1)];
}
