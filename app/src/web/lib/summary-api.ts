import { workspaceCall } from "./api";
import type { SummaryApiRow } from "./summary-table";
import type { SummaryFacets } from "./summary-nav";

export interface SummaryAnswer extends SummaryFacets {
  /** The currency of the rows: the one asked for, else the most frequent; null in a workspace with no operation. */
  currency: string | null;
  rows: SummaryApiRow[];
}

/** The aggregated rows of a period (in `currency`, else in the most frequent one) with the years and currencies of the workspace; null when the request fails. */
export async function fetchSummary(workspaceId: string, from: string, to: string, currency: string): Promise<SummaryAnswer | null> {
  const query = new URLSearchParams({ from, to });
  if (currency) query.set("currency", currency);
  const out = await workspaceCall(`/api/workspaces/${encodeURIComponent(workspaceId)}/summary?${query}`, "GET");
  return out.ok ? (out.body as SummaryAnswer) : null;
}
