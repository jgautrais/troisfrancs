import { workspaceCall } from "./api";
import type { OperationValues } from "./operation-form";
import type { BudgetLine } from "./budget-lines";
import type { CategoryLabel } from "./category-mark";
import type { RepeatBody } from "./recurrence-form";
import type { ScheduleItem } from "./recurrence-page";
import type { ScheduleCounts, ScheduleRule, Scope, ScopeCounts } from "./recurrence-scope";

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
  /** The "Budget remaining" lines of the page, each with the number of operations that come before it. */
  budgetLines: BudgetLine[];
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
  return out.ok ? { operations: out.body.operations, budgetLines: out.body.budgetLines ?? [], total: out.body.total, dayTotals: out.body.dayTotals ?? {}, hasRunningBalance: !!out.body.hasRunningBalance } : null;
}

/** What the API takes: the filing and the payee are optional (a new operation without them sends none) and null clears them. */
export type OperationBody = Omit<OperationValues, "id" | "categoryId" | "subcategoryId" | "payeeId" | "payeeName"> & {
  categoryId?: string | null;
  subcategoryId?: string | null;
  payeeId?: string | null;
};

/** Where a deleted occurrence goes back to: its Schedule and slot (the slot stops being skipped). */
export interface Restore {
  scheduleId: string;
  slot: string;
  exception?: boolean;
}

/** Each call returns the operation as stored, or the error code of the server ("network" when unreachable). */
export async function createOperation(workspaceId: string, input: OperationBody & { repeat?: RepeatBody; restore?: Restore }): Promise<{ operation: OperationValues } | { code: string }> {
  const out = await workspaceCall(base(workspaceId), "POST", input);
  return out.ok ? { operation: out.body } : { code: out.code };
}

export async function updateOperation(workspaceId: string, id: string, changes: Partial<OperationBody> & { scope?: Scope; today?: string }): Promise<{ operation: OperationValues } | { code: string }> {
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

/** A Schedule as the API answers (`GET /schedules/:id`): its default content and its rule. */
export interface ScheduleValues extends ScheduleRule {
  id: string;
  accountId: string;
  /** The account the money reaches when each occurrence is a transfer (`accountId` is then the source, `amount` absolute); null otherwise. */
  targetAccountId?: string | null;
  amount: number;
  description: string | null;
  payeeId: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
}

const schedulePath = (workspaceId: string, id: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/schedules/${encodeURIComponent(id)}`;

export async function fetchSchedule(workspaceId: string, id: string): Promise<ScheduleValues | null> {
  const out = await workspaceCall(schedulePath(workspaceId, id), "GET");
  return out.ok ? out.body : null;
}

/** What each scope of an edit or a deletion reaches, for the Occurrence `id`; null when the request fails. */
export async function fetchOccurrenceScopes(workspaceId: string, id: string, today: string): Promise<ScopeCounts | null> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}/scopes?today=${today}`, "GET");
  return out.ok ? out.body : null;
}

/** The open Occurrences of a Schedule (what the rule editor changes); null when the request fails. */
export async function fetchScheduleScopes(workspaceId: string, id: string, today: string): Promise<ScheduleCounts | null> {
  const out = await workspaceCall(`${schedulePath(workspaceId, id)}/scopes?today=${today}`, "GET");
  return out.ok ? out.body : null;
}

/** What a scoped deletion removed, and the Settled occurrences it left as ordinary operations. */
export interface Deleted {
  deleted: number;
  detached: number;
}

/** Deletes an occurrence with a scope; the browser's today goes with the scopes that need it. */
export async function deleteOccurrence(workspaceId: string, id: string, scope: Scope, today: string): Promise<Deleted | { code: string }> {
  const query = scope === "occurrence" ? "scope=occurrence" : `scope=${scope}&today=${today}`;
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}?${query}`, "DELETE");
  return out.ok ? { deleted: out.body.deleted, detached: out.body.detached } : { code: out.code };
}

/** The rule editor's save (`PATCH /schedules/:id`): how many occurrences were created, removed and detached. */
export async function updateSchedule(workspaceId: string, id: string, body: object): Promise<{ created: number; removed: number; detached: number } | { code: string }> {
  const out = await workspaceCall(schedulePath(workspaceId, id), "PATCH", body);
  return out.ok ? { created: out.body.created, removed: out.body.removed, detached: out.body.detached } : { code: out.code };
}

const schedulesPath = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/schedules`;

/** The Recurrences page's list: every Schedule with its next date and counts at `today`; null when the request fails. */
export async function fetchScheduleItems(workspaceId: string, today: string): Promise<ScheduleItem[] | null> {
  const out = await workspaceCall(`${schedulesPath(workspaceId)}?today=${today}`, "GET");
  return out.ok ? out.body : null;
}

/** How many Schedules the workspace has (the count of the menu); null when the request fails. */
export async function fetchScheduleCount(workspaceId: string): Promise<number | null> {
  const out = await workspaceCall(schedulesPath(workspaceId), "GET");
  return out.ok ? out.body.length : null;
}

/** "Stop": the rule ends before its first upcoming occurrence, which and the following go. */
export async function stopSchedule(workspaceId: string, id: string, today: string): Promise<Deleted | { code: string }> {
  const out = await workspaceCall(`${schedulePath(workspaceId, id)}/stop?today=${today}`, "POST");
  return out.ok ? { deleted: out.body.deleted, detached: out.body.detached } : { code: out.code };
}

/** Deletes the whole Schedule: its upcoming occurrences go, the others stay as ordinary transactions. */
export async function deleteSchedule(workspaceId: string, id: string, today: string): Promise<Deleted | { code: string }> {
  const out = await workspaceCall(`${schedulePath(workspaceId, id)}?today=${today}`, "DELETE");
  return out.ok ? { deleted: out.body.deleted, detached: out.body.detached } : { code: out.code };
}
