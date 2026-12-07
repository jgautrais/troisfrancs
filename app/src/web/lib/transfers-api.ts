import { workspaceCall } from "./api";
import type { TransferBody, TransferValues } from "./transfer-form";

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/transfers`;

/** What the API answers for a transfer: the common fields once, plus the ids of the two operations. */
export type StoredTransfer = TransferValues & { sourceOperationId: string; targetOperationId: string };

/** Each call returns the transfer as stored, or the error code of the server ("network" when unreachable). */
export async function createTransfer(workspaceId: string, input: TransferBody): Promise<{ transfer: StoredTransfer } | { code: string }> {
  const out = await workspaceCall(base(workspaceId), "POST", input);
  return out.ok ? { transfer: out.body } : { code: out.code };
}

export async function updateTransfer(workspaceId: string, id: string, changes: Partial<TransferBody>): Promise<{ transfer: StoredTransfer } | { code: string }> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}`, "PATCH", changes);
  return out.ok ? { transfer: out.body } : { code: out.code };
}

/** Null on success (both sides are gone), else the error code. */
export async function deleteTransfer(workspaceId: string, id: string): Promise<string | null> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}`, "DELETE");
  return out.ok ? null : out.code;
}
