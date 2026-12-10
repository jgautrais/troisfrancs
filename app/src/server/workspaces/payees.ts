import type { PayeeCounts, WorkspaceScope } from "./scoped";
import type { Failure, Outcome } from "./service";

export const PAYEES_MAX = 1000;
export const PAYEE_NAME_MAX = 100;

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

export interface PayeeNode extends PayeeCounts {
  id: string;
  name: string;
}

const NO_OPERATIONS: PayeeCounts = { operationCount: 0, unlabelledCount: 0 };

/** Trimmed name with its runs of spaces collapsed to one and composed (NFC), or null when it is not a string of 1 to 100 characters. */
export function cleanPayeeName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ").normalize("NFC");
  return name.length >= 1 && name.length <= PAYEE_NAME_MAX ? name : null;
}

/**
 * Every payee of the workspace (1000 at most, no pagination) in name order regardless of case and accents (the database
 * orders, the interface never re-sorts), each with its operation counts, and the operations without payee: three queries, whatever the size.
 */
export async function listPayees(scope: WorkspaceScope): Promise<{ payees: PayeeNode[]; noPayeeCount: number }> {
  const [payees, counts, noPayeeCount] = await Promise.all([scope.payees.list(), scope.operations.payeeCounts(), scope.operations.countWithoutPayee()]);
  return { payees: payees.map((p) => ({ ...p, ...(counts.get(p.id) ?? NO_OPERATIONS) })), noPayeeCount };
}

export function createPayee(scope: WorkspaceScope, input: { name?: unknown }): Promise<Outcome<PayeeNode>> {
  const name = cleanPayeeName(input.name);
  if (!name) return Promise.resolve(fail("invalid_name", 400));
  return scope.locked(async (_a, _o, _c, _s, payees): Promise<Outcome<PayeeNode>> => {
    if ((await payees.count()) >= PAYEES_MAX) return fail("limit_reached", 409);
    const row = await payees.insert({ name });
    return row === "name_taken" ? fail("name_taken", 409) : { ok: true, value: { ...row, ...NO_OPERATIONS } };
  });
}

/** Renames a payee; changing the case or accents of its own name is allowed. */
export function updatePayee(scope: WorkspaceScope, id: string, input: { name?: unknown }): Promise<Outcome<PayeeNode>> {
  const name = cleanPayeeName(input.name);
  if (!name) return Promise.resolve(fail("invalid_name", 400));
  return scope.locked(async (_a, operations, _c, _s, payees): Promise<Outcome<PayeeNode>> => {
    const row = await payees.update(id, { name });
    if (row === undefined) return fail("payee_not_found", 404);
    if (row === "name_taken") return fail("name_taken", 409);
    const counts = (await operations.payeeCounts(id)).get(id) ?? NO_OPERATIONS;
    return { ok: true, value: { ...row, ...counts } };
  });
}

/** Deletes a payee for good; its operations stay without payee. Answers the counts the confirmation announced. */
export function deletePayee(scope: WorkspaceScope, id: string): Promise<Outcome<PayeeCounts>> {
  return scope.locked(async (_a, operations, _c, _s, payees, _t, schedules): Promise<Outcome<PayeeCounts>> => {
    if (!(await payees.get(id))) return fail("payee_not_found", 404);
    // A Schedule identified by this payee alone would be left with neither description nor payee (as an operation would).
    if ((await schedules.countNamedByPayeeOnly(id)) > 0) return fail("payee_used_by_schedule", 422);
    const counts = (await operations.payeeCounts(id)).get(id) ?? NO_OPERATIONS;
    await payees.remove(id);
    return { ok: true, value: counts };
  });
}
