/** What the Balance chart at the top of the dashboard asks for and draws: every Currency, the current month and the next. */
import { endOfMonth } from "./dashboard";
import type { BalanceAccount } from "./balance-chart";
import { chartData, type BalanceSeriesAnswer } from "./summary-balance";

export type DashboardBalanceAnswer = BalanceSeriesAnswer;

export interface DashboardBlock {
  currency: string;
  days: string[];
  accounts: BalanceAccount[];
  /** Sum of the Accounts on `today`, in minor units: the value of the chart on that day. */
  total: number;
}

/** The current month and the next one, whole. */
export function dashboardBalanceRange(today: string): { from: string; to: string } {
  const [y, mo] = today.split("-").map(Number) as [number, number];
  const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, "0")}-01`;
  return { from: `${today.slice(0, 7)}-01`, to: endOfMonth(next) };
}

/** One request for all the Currencies and Accounts (no `currency`, no `accountId`): never one per Account. */
export function dashboardBalancePath(workspaceId: string, today: string): string {
  const query = new URLSearchParams({ ...dashboardBalanceRange(today), today });
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/balance-series?${query}`;
}

/** One block per Currency, by code, each with its Accounts in the order of `accounts` (the order that gives the marks). */
export function dashboardBlocks(
  answer: DashboardBalanceAnswer,
  accounts: readonly { id: string; name: string; color: string; currency: string }[],
  today: string,
): DashboardBlock[] {
  const blocks: DashboardBlock[] = [];
  for (const currency of [...new Set(answer.series.map((s) => s.currency))].sort()) {
    const mine = { series: answer.series.filter((s) => s.currency === currency) };
    const data = chartData(mine, accounts.filter((a) => a.currency === currency));
    if (!data) continue;
    const at = Math.max(0, data.days.indexOf(today));
    blocks.push({ currency, ...data, total: data.accounts.reduce((sum, a) => sum + (a.values[at] ?? 0), 0) });
  }
  return blocks;
}
