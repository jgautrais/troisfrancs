import { workspaceCall } from "./api";
import type { PayeeNode } from "./payee-manage";

/** A payee as the API lists it (the selector and the filter call it that). */
export type Payee = PayeeNode;

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/payees`;
const one = (workspaceId: string, id: string) => `${base(workspaceId)}/${encodeURIComponent(id)}`;

/** Each call returns the result, or the error code of the server ("network" when unreachable). */
export type Outcome<T> = { value: T } | { code: string };

/** The payees of a workspace in name order, null when the request fails. */
export async function fetchPayees(workspaceId: string): Promise<PayeeNode[] | null> {
  const out = await workspaceCall(base(workspaceId), "GET");
  return out.ok ? out.body.payees : null;
}

export async function createPayee(workspaceId: string, name: string): Promise<Outcome<PayeeNode>> {
  const out = await workspaceCall(base(workspaceId), "POST", { name });
  return out.ok ? { value: out.body } : { code: out.code };
}

export async function renamePayee(workspaceId: string, id: string, name: string): Promise<Outcome<PayeeNode>> {
  const out = await workspaceCall(one(workspaceId, id), "PATCH", { name });
  return out.ok ? { value: out.body } : { code: out.code };
}

/** Null on success, else the error code. */
export async function deletePayee(workspaceId: string, id: string): Promise<string | null> {
  const out = await workspaceCall(one(workspaceId, id), "DELETE");
  return out.ok ? null : out.code;
}
