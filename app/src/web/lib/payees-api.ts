import { workspaceCall } from "./api";
import type { Filing } from "./category-manage";
import type { PayeeNode } from "./payee-manage";
import type { PayeeChange } from "./payee-offer";

/** A payee as the API lists it (the selector and the filter call it that). */
export type Payee = PayeeNode;

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/payees`;
const one = (workspaceId: string, id: string) => `${base(workspaceId)}/${encodeURIComponent(id)}`;

/** Each call returns the result, or the error code of the server ("network" when unreachable). */
export type Outcome<T> = { value: T } | { code: string };

/** The payees of a workspace in name order, and how many operations have none; null when the request fails. */
export async function fetchPayeeList(workspaceId: string): Promise<{ payees: PayeeNode[]; noPayeeCount: number } | null> {
  const out = await workspaceCall(base(workspaceId), "GET");
  return out.ok ? { payees: out.body.payees, noPayeeCount: out.body.noPayeeCount ?? 0 } : null;
}

/** The payees of a workspace in name order, null when the request fails. */
export async function fetchPayees(workspaceId: string): Promise<PayeeNode[] | null> {
  return (await fetchPayeeList(workspaceId))?.payees ?? null;
}

export async function createPayee(workspaceId: string, name: string): Promise<Outcome<PayeeNode>> {
  const out = await workspaceCall(base(workspaceId), "POST", { name });
  return out.ok ? { value: out.body } : { code: out.code };
}

export async function renamePayee(workspaceId: string, id: string, name: string): Promise<Outcome<PayeeNode>> {
  const out = await workspaceCall(one(workspaceId, id), "PATCH", { name });
  return out.ok ? { value: out.body } : { code: out.code };
}

/** Sets or clears the default category of a payee; its name is left as it is. */
export async function setPayeeDefault(workspaceId: string, id: string, filing: Filing): Promise<Outcome<PayeeNode>> {
  return changePayeeDefault(workspaceId, id, { defaultCategoryId: filing.categoryId, defaultSubcategoryId: filing.subcategoryId });
}

/** Changes the default category of a payee, or whether the form offers one. */
export async function changePayeeDefault(workspaceId: string, id: string, change: PayeeChange): Promise<Outcome<PayeeNode>> {
  const out = await workspaceCall(one(workspaceId, id), "PATCH", change);
  return out.ok ? { value: out.body } : { code: out.code };
}

/** Null on success, else the error code. */
export async function deletePayee(workspaceId: string, id: string): Promise<string | null> {
  const out = await workspaceCall(one(workspaceId, id), "DELETE");
  return out.ok ? null : out.code;
}

/** Moves everything of `id` to `into`, then deletes `id`; answers the payee that is kept, with its counts. */
export async function mergePayee(workspaceId: string, id: string, into: string): Promise<Outcome<PayeeNode>> {
  const out = await workspaceCall(`${one(workspaceId, id)}/merge`, "POST", { into });
  return out.ok ? { value: out.body } : { code: out.code };
}
