/** What the Balance chart at the top of the dashboard asks for and draws: every Currency, the current month and the next. */
import type { Account } from "./accounts";
import type { BalanceAccount } from "./balance-chart";
import { accountPeriodMonths, periodBounds } from "./summary-nav";
import { balanceSeriesPath, chartData, type BalanceSeriesAnswer } from "./summary-balance";

export interface DashboardBlock {
  currency: string;
  days: string[];
  accounts: BalanceAccount[];
  /** Sum of the Accounts on `today`, in minor units: the value of the chart on that day. */
  total: number;
}

/** The current month and the next one, whole. */
export const dashboardBalanceRange = (today: string): { from: string; to: string } => periodBounds(accountPeriodMonths("short", today));

/** One request for all the Currencies and Accounts (no `currency`, no `accountId`): never one per Account. */
export const dashboardBalancePath = (workspaceId: string, today: string): string => balanceSeriesPath(workspaceId, dashboardBalanceRange(today), today);

/** One block per Currency, by code, each with its Accounts in the order of `accounts` (the order that gives the marks). */
export function dashboardBlocks(
  answer: BalanceSeriesAnswer,
  accounts: readonly Pick<Account, "id" | "name" | "color" | "currency">[],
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
