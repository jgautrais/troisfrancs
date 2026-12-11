import { workspaceCall } from "./api";
import type { Deleted, Restore } from "./operations-api";
import type { RepeatBody } from "./recurrence-form";
import type { Scope } from "./recurrence-scope";
import type { TransferBody, TransferValues } from "./transfer-form";

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/transfers`;

/** What the API answers for a transfer: the common fields once, plus the ids of the two operations. */
export type StoredTransfer = TransferValues & { sourceOperationId: string; targetOperationId: string };

/** Each call returns the transfer as stored, or the error code of the server ("network" when unreachable). */
export async function createTransfer(workspaceId: string, input: TransferBody & { repeat?: RepeatBody; restore?: Restore }): Promise<{ transfer: StoredTransfer } | { code: string }> {
  const out = await workspaceCall(base(workspaceId), "POST", input);
  return out.ok ? { transfer: out.body } : { code: out.code };
}

/** `scope` and `today` go with a write on an occurrence of a recurrence (the scopes that need it); `repeat` is the rule of a split. */
export async function updateTransfer(workspaceId: string, id: string, changes: Partial<TransferBody> & { scope?: Scope; today?: string }): Promise<{ transfer: StoredTransfer } | { code: string }> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}`, "PATCH", changes);
  return out.ok ? { transfer: out.body } : { code: out.code };
}

/** Null on success (both sides are gone), else the error code. */
export async function deleteTransfer(workspaceId: string, id: string): Promise<string | null> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}`, "DELETE");
  return out.ok ? null : out.code;
}

/** Deletes an occurrence of a recurrence with a scope; the browser's today goes with the scopes that need it. */
export async function deleteTransferOccurrence(workspaceId: string, id: string, scope: Scope, today: string): Promise<Deleted | { code: string }> {
  const query = scope === "occurrence" ? "scope=occurrence" : `scope=${scope}&today=${today}`;
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}?${query}`, "DELETE");
  return out.ok ? { deleted: out.body.deleted, detached: out.body.detached } : { code: out.code };
}

/** Makes an existing transfer the first occurrence of a new recurrence; answers how many occurrences exist now. */
export async function repeatTransfer(workspaceId: string, id: string, rule: RepeatBody): Promise<{ occurrenceCount: number } | { code: string }> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}/repeat`, "POST", rule);
  return out.ok ? { occurrenceCount: out.body.occurrenceCount } : { code: out.code };
}
