/** What the Balance chart asks for and draws, in the Summary, on the page of an Account and on the dashboard. */
import type { Account } from "./accounts";
import type { BalanceAccount } from "./balance-chart";

/** The answer of `GET /api/workspaces/:id/balance-series` (the fields the chart reads). */
export interface BalanceSeriesAnswer {
  series: { accountId: string; currency: string; points: { date: string; balance: number; projected: boolean }[] }[];
}

/** One Account's series as the endpoint answers it. */
export type AccountSeries = BalanceSeriesAnswer["series"][number];

/** What the chart needs of an Account. */
export type ChartAccountInfo = Pick<Account, "id" | "name" | "color">;

/** The request of a period (`from`, `to`): the Accounts chosen, else every Account (of the Currency when one is given). */
export function balanceSeriesPath(workspaceId: string, range: { from: string; to: string }, today: string, filter: { currency?: string; accountIds?: readonly string[] } = {}): string {
  const query = new URLSearchParams({ from: range.from, to: range.to, today });
  if (filter.currency) query.set("currency", filter.currency);
  for (const id of filter.accountIds ?? []) query.append("accountId", id);
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/balance-series?${query}`;
}

/** The line of the chart for an Account; a missing series is a flat line at zero over `length` days. */
export function chartAccount(account: ChartAccountInfo, series: AccountSeries | undefined, length = 0): BalanceAccount {
  return { id: account.id, name: account.name, swatch: account.color, values: series ? series.points.map((p) => p.balance) : Array.from({ length }, () => 0) };
}

/** The days and the Accounts of the chart, in the order of `accounts` (which gives the marks); null when there is nothing to draw. */
export function chartData(answer: BalanceSeriesAnswer, accounts: readonly ChartAccountInfo[]): { days: string[]; accounts: BalanceAccount[] } | null {
  const byId = new Map(answer.series.map((s) => [s.accountId, s]));
  const shown = accounts.filter((a) => byId.has(a.id));
  const first = shown[0] ? byId.get(shown[0].id) : undefined;
  if (!first || first.points.length === 0) return null;
  return { days: first.points.map((p) => p.date), accounts: shown.map((a) => chartAccount(a, byId.get(a.id))) };
}
