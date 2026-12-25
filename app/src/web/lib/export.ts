import { apiQuery, type View } from "./account-view";
import { apiFetch } from "./api";
import type { Locale } from "./format";
import { localToday } from "./today";

const workspacePath = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}`;

/** The CSV of the view of the Operations page: its filters and sort, every page of them. */
export function csvExportUrl(workspaceId: string, view: View, locale: Locale, today = localToday()): string {
  const params = new URLSearchParams(apiQuery(undefined, view, today));
  for (const key of ["page", "pageSize", "balance"]) params.delete(key);
  params.set("locale", locale);
  return `${workspacePath(workspaceId)}/operations/export?${params}`;
}

/** The whole workspace as JSON; `today` names the file. */
export const jsonExportUrl = (workspaceId: string, today = localToday()) => `${workspacePath(workspaceId)}/export?today=${today}`;

export type ExportErrorKey = "export_error_busy" | "export_error";

/** The server names the file; the browser writes it as it comes, the page never holds it. */
function saveLink(url: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}

/**
 * Asks with HEAD whether the export is accepted, then hands it to the browser; null, or the message of the refusal.
 * A HEAD answer has no body: the status alone tells that too many exports are running.
 */
export async function download(url: string, { request = apiFetch, save = saveLink } = {}): Promise<ExportErrorKey | null> {
  try {
    const res = await request(url, { method: "HEAD" });
    if (!res.ok) return res.status === 503 ? "export_error_busy" : "export_error";
  } catch {
    return "export_error";
  }
  save(url);
  return null;
}
