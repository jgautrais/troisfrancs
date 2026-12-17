import { addDays } from "../../shared/day";
import type { BalanceAccount } from "./balance-chart";
import { accountPeriodSearch, type AccountPeriod } from "./summary-nav";

/** One Account's series as the endpoint answers it. */
export interface AccountSeries {
  accountId: string;
  currency: string;
  points: { date: string; balance: number; projected: boolean }[];
}

/** Every day from `from` to `to`, both included. */
export function chartDays(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** The line of the chart for an Account; a missing series is a flat line at zero over `length` days. */
export function chartAccount(account: { id: string; name: string; color: string }, series: AccountSeries | undefined, length = 0): BalanceAccount {
  return { id: account.id, name: account.name, swatch: account.color, values: series ? series.points.map((p) => p.balance) : Array.from({ length }, () => 0) };
}

export const chartView = (period: AccountPeriod): "short" | "long" => (period === "short" ? "short" : "long");

/** The year before or after, `null` when the address cannot spell it (four digits). */
export function shiftYear(year: number, step: 1 | -1): number | null {
  const next = year + step;
  return next >= 1000 && next <= 9999 ? next : null;
}

/** An address query (`?a=1&b=2`) with its `period` set to `period` (removed for the default), every other parameter kept as it is. */
export function withPeriod(search: string, period: AccountPeriod): string {
  const params = new URLSearchParams(search);
  const wanted = new URLSearchParams(accountPeriodSearch(period)).get("period");
  if (wanted === null) params.delete("period");
  else params.set("period", wanted);
  const text = params.toString();
  return text ? `?${text}` : "";
}
