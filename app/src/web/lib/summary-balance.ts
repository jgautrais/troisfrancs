/** What the Balance chart of the Summary asks for and draws, from the filters of the Summary. */
import type { BalanceAccount } from "./balance-chart";

/** The answer of `GET /api/workspaces/:id/balance-series` (the fields the chart reads). */
export interface BalanceSeriesAnswer {
  series: { accountId: string; currency: string; points: { date: string; balance: number; projected: boolean }[] }[];
}

interface AccountInfo {
  id: string;
  name: string;
  color: string;
}

/** The request of a period (`from`, `to`): the Accounts chosen, else every Account of the Currency. */
export function balanceSeriesPath(workspaceId: string, range: { from: string; to: string }, currency: string, accountIds: readonly string[], today: string): string {
  const query = new URLSearchParams({ from: range.from, to: range.to, today });
  if (currency) query.set("currency", currency);
  for (const id of accountIds) query.append("accountId", id);
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/balance-series?${query}`;
}

/** The days and the Accounts of the chart, in the order of `accounts` (which gives the marks); null when there is nothing to draw. */
export function chartData(answer: BalanceSeriesAnswer, accounts: readonly AccountInfo[]): { days: string[]; accounts: BalanceAccount[] } | null {
  const byId = new Map(answer.series.map((s) => [s.accountId, s]));
  const shown = accounts.filter((a) => byId.has(a.id));
  const first = shown[0] ? byId.get(shown[0].id) : undefined;
  if (!first || first.points.length === 0) return null;
  return {
    days: first.points.map((p) => p.date),
    accounts: shown.map((a) => ({ id: a.id, name: a.name, swatch: a.color, values: byId.get(a.id)!.points.map((p) => p.balance) })),
  };
}
