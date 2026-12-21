import { buildFlowModel, type FlowInput, type FlowLabels } from "./flow-model";
import type { CategoryNode } from "./category-manage";
import type { SummaryApiRow, SummaryTransferRow } from "./summary-table";

/** What the Summary already holds for its table: the Money flow chart draws from it, with no request of its own. */
export interface SummaryData {
  rows: SummaryApiRow[];
  transfers: SummaryTransferRow[];
  tree: CategoryNode[];
  /** The Accounts of the workspace (the names of the transfer nodes). */
  accounts: readonly { id: string; name: string }[];
}

/** The desktop form of the chart from 760px, the mobile drill-down under it. */
export const FLOW_DESKTOP_QUERY = "(min-width: 760px)";

export function flowInputOf(
  workspaceId: string,
  data: SummaryData,
  view: { months: readonly string[]; month: string | null; currency: string; selected: readonly string[] },
): Omit<FlowInput, "labels" | "openOthers"> {
  return { workspaceId, ...data, months: view.months, month: view.month, currency: view.currency, selectedAccounts: view.selected };
}

const noLabels: FlowLabels = { noCategory: "", noSubcategory: "", others: "", available: "", drawn: "", saved: "", transferIn: (n) => n, transferOut: (n) => n };

/** No operation to draw over the period (or the month): the Summary says so in place of the chart. */
export const flowHasNothing = (input: Omit<FlowInput, "labels" | "openOthers">): boolean => buildFlowModel({ ...input, labels: noLabels }).empty;
