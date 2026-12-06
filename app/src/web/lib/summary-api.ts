import { workspaceCall } from "./api";
import type { SummaryApiRow } from "./summary-table";

/** The aggregated rows of a period and currency, null when the request fails. */
export async function fetchSummary(workspaceId: string, from: string, to: string, currency: string): Promise<SummaryApiRow[] | null> {
  const query = new URLSearchParams({ from, to, currency });
  const out = await workspaceCall(`/api/workspaces/${encodeURIComponent(workspaceId)}/summary?${query}`, "GET");
  return out.ok ? out.body.rows : null;
}
