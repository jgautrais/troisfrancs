import { workspaceCall } from "./api";
import type { SummaryApiRow, SummaryTransferRow } from "./summary-table";
import type { SummaryFacets } from "./summary-nav";

export interface SummaryAnswer extends SummaryFacets {
  /** The accounts counted (as the server applied them); null: every account of the currency. */
  accountIds: string[] | null;
  /** The currency of the rows: the one asked for, else the most frequent; null in a workspace with no operation. */
  currency: string | null;
  rows: SummaryApiRow[];
  /** The nets of the transfers crossing the border of the selection (empty without a selection). */
  transfers: SummaryTransferRow[];
  /** The last day the recurring operations are created up to ("YYYY-MM-DD"); null when no Schedule goes on past it. */
  recurrenceHorizon: string | null;
}

/** The aggregated rows of a period (in `currency`, else in the most frequent one, of `accountIds`, else of every account) with the years and currencies of the workspace; null when the request fails. */
export async function fetchSummary(workspaceId: string, from: string, to: string, currency: string, accountIds: readonly string[] = [], today?: string): Promise<SummaryAnswer | null> {
  const query = new URLSearchParams({ from, to });
  if (currency) query.set("currency", currency);
  // The Budget remainders start from the browser's day.
  if (today) query.set("today", today);
  for (const id of accountIds) query.append("accountId", id);
  const out = await workspaceCall(`/api/workspaces/${encodeURIComponent(workspaceId)}/summary?${query}`, "GET");
  return out.ok ? (out.body as SummaryAnswer) : null;
}
