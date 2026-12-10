import { workspaceCall } from "./api";
import type { OperationValues } from "./operation-form";
import type { CategoryLabel } from "./category-mark";
import type { RepeatBody } from "./recurrence-form";

/** One row of the list, as the API answers: the operation and what the table shows of its account. */
export interface OperationRow extends OperationValues, CategoryLabel {
  accountName: string;
  accountColor: string;
  currency: string;
  /** Balance of the account after this operation; null when the API does not compute it for the query. */
  runningBalance: number | null;
  /** Set on each side of a transfer (its id and the account of the other side), null for an ordinary operation. */
  transfer?: { id: string; counterpartAccountId: string } | null;
  /** True on the one row that stands for both sides of a transfer (the source side; the account of the other side is the target). */
  merged?: boolean;
  /** Name and swatch of the account of the other side of a transfer; null for an ordinary operation. */
  counterpartAccountName?: string | null;
  counterpartAccountColor?: string | null;
}

export interface OperationPage {
  operations: OperationRow[];
  /** Number of rows after the filters, whatever the page. */
  total: number;
  /** Sum of the whole day for each date of the rows (null: mixed accounts); empty when the list is not sorted by date. */
  dayTotals: Record<string, number | null>;
  /** False when the query was sorted or filtered: the balance column is then absent. */
  hasRunningBalance: boolean;
}

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/operations`;

/** The page asked for (`query` from `apiQuery`), null when the request fails. */
export async function fetchOperationPage(workspaceId: string, query: string): Promise<OperationPage | null> {
  const out = await workspaceCall(`${base(workspaceId)}?${query}`, "GET");
  return out.ok ? { operations: out.body.operations, total: out.body.total, dayTotals: out.body.dayTotals ?? {}, hasRunningBalance: !!out.body.hasRunningBalance } : null;
}

/** What the API takes: the filing and the payee are optional (a new operation without them sends none) and null clears them. */
export type OperationBody = Omit<OperationValues, "id" | "categoryId" | "subcategoryId" | "payeeId" | "payeeName"> & {
  categoryId?: string | null;
  subcategoryId?: string | null;
  payeeId?: string | null;
};

/** Each call returns the operation as stored, or the error code of the server ("network" when unreachable). */
export async function createOperation(workspaceId: string, input: OperationBody & { repeat?: RepeatBody }): Promise<{ operation: OperationValues } | { code: string }> {
  const out = await workspaceCall(base(workspaceId), "POST", input);
  return out.ok ? { operation: out.body } : { code: out.code };
}

export async function updateOperation(workspaceId: string, id: string, changes: Partial<OperationBody>): Promise<{ operation: OperationValues } | { code: string }> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}`, "PATCH", changes);
  return out.ok ? { operation: out.body } : { code: out.code };
}

/** Null on success, else the error code. */
export async function deleteOperation(workspaceId: string, id: string): Promise<string | null> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}`, "DELETE");
  return out.ok ? null : out.code;
}

/** Makes an existing operation the first occurrence of a new recurrence; answers how many occurrences exist now. */
export async function repeatOperation(workspaceId: string, id: string, rule: RepeatBody): Promise<{ occurrenceCount: number } | { code: string }> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}/repeat`, "POST", rule);
  return out.ok ? { occurrenceCount: out.body.occurrenceCount } : { code: out.code };
}
