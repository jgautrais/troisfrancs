import { addDays } from "../../shared/day";
import { accountPeriodSearch, type AccountPeriod } from "./summary-nav";

/** Every day from `from` to `to`, both included. */
export function chartDays(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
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
