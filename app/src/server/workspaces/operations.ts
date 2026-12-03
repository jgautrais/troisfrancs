import { isValidMinor } from "../../shared/money";
import { staysInRange } from "./balance-range";
import type { OperationInput, OperationView, WorkspaceScope } from "./scoped";
import type { Failure, Outcome } from "./service";
import { isValidDay } from "../../shared/day";

export const DESCRIPTION_MAX = 200;

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

type Input = { accountId?: unknown; amount?: unknown; date?: unknown; description?: unknown; cleared?: unknown };

/** Trimmed description of 1 to 200 characters, or null. */
export function cleanDescription(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= 1 && text.length <= DESCRIPTION_MAX ? text : null;
}

/** Validates the fields that are present; the others stay out of the result. */
function parse(input: Input): Outcome<Partial<OperationInput>> {
  const changes: Partial<OperationInput> = {};
  if (input.accountId !== undefined) {
    if (typeof input.accountId !== "string" || input.accountId === "") return fail("account_not_found", 404);
    changes.accountId = input.accountId;
  }
  if (input.amount !== undefined) {
    if (!isValidMinor(input.amount) || input.amount === 0) return fail("invalid_amount", 400);
    changes.amount = input.amount;
  }
  if (input.date !== undefined) {
    if (!isValidDay(input.date)) return fail("invalid_date", 400);
    changes.date = input.date;
  }
  if (input.description !== undefined) {
    const description = cleanDescription(input.description);
    if (!description) return fail("invalid_description", 400);
    changes.description = description;
  }
  if (input.cleared !== undefined) {
    if (typeof input.cleared !== "boolean") return fail("invalid_cleared", 400);
    changes.cleared = input.cleared;
  }
  return { ok: true, value: changes };
}

/** Creates an operation on an account of the workspace (an unknown account, or another workspace's, is a 404). */
export function createOperation(scope: WorkspaceScope, input: Input): Promise<Outcome<OperationView>> {
  const parsed = parse(input);
  if (!parsed.ok) return Promise.resolve(parsed);
  const { accountId, amount, date, description, cleared } = parsed.value;
  if (accountId === undefined || amount === undefined || date === undefined || description === undefined) {
    // The first missing field names the error, in the order of the form.
    const missing = amount === undefined ? "invalid_amount" : date === undefined ? "invalid_date" : description === undefined ? "invalid_description" : null;
    return Promise.resolve(missing ? fail(missing, 400) : fail("account_not_found", 404));
  }
  return scope.locked(async (accounts, operations): Promise<Outcome<OperationView>> => {
    if (!(await accounts.get(accountId))) return fail("account_not_found", 404);
    if (!(await staysInRange(accounts, operations, Math.abs(amount)))) return fail("balance_out_of_range", 409);
    const row = await operations.insert({ accountId, amount, date, description, cleared: cleared ?? false });
    return row ? { ok: true, value: row } : fail("account_not_found", 404);
  });
}

/** Changes the given fields. Moving to another account is allowed within one currency only (409 `currency_mismatch`). */
export function updateOperation(scope: WorkspaceScope, id: string, input: Input): Promise<Outcome<OperationView>> {
  const parsed = parse(input);
  if (!parsed.ok) return Promise.resolve(parsed);
  const changes = parsed.value;
  if (Object.keys(changes).length === 0) return Promise.resolve(fail("nothing_to_change", 400));
  return scope.locked(async (accounts, operations): Promise<Outcome<OperationView>> => {
    const current = await operations.get(id);
    if (!current) return fail("operation_not_found", 404);
    if (changes.accountId !== undefined && changes.accountId !== current.accountId) {
      const [from, to] = [await accounts.get(current.accountId), await accounts.get(changes.accountId)];
      if (!to) return fail("account_not_found", 404);
      if (from && from.currency !== to.currency) return fail("currency_mismatch", 409);
    }
    if (changes.amount !== undefined && !(await staysInRange(accounts, operations, Math.abs(changes.amount) - Math.abs(current.amount)))) {
      return fail("balance_out_of_range", 409);
    }
    const row = await operations.update(id, changes);
    return row ? { ok: true, value: row } : fail("operation_not_found", 404);
  });
}

/** Deletes an operation for good. */
export function deleteOperation(scope: WorkspaceScope, id: string): Promise<Outcome<null>> {
  return scope.locked(async (_accounts, operations): Promise<Outcome<null>> =>
    (await operations.remove(id)) ? { ok: true, value: null } : fail("operation_not_found", 404),
  );
}
