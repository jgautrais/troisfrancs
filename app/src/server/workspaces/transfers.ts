import { isValidDay } from "../../shared/day";
import { isValidMinor } from "../../shared/money";
import { staysInRange } from "./balance-range";
import { confirmed, DESCRIPTION_MAX } from "./operations";
import type { AccountQueries, TransferInput, TransferView, WorkspaceScope } from "./scoped";
import type { Failure, Outcome } from "./service";

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

type Input = { sourceAccountId?: unknown; targetAccountId?: unknown; amount?: unknown; date?: unknown; description?: unknown; cleared?: unknown; estimated?: unknown };

const isId = (value: unknown): value is string => typeof value === "string" && value !== "";

/** Validates the fields that are present; the others stay out of the result. */
function parse(input: Input): Outcome<Partial<TransferInput>> {
  const changes: Partial<TransferInput> = {};
  for (const [key, error] of [["sourceAccountId", "invalid_source"], ["targetAccountId", "invalid_target"]] as const) {
    if (input[key] === undefined) continue;
    if (!isId(input[key])) return fail(error, 400);
    changes[key] = input[key];
  }
  if (input.amount !== undefined) {
    if (!isValidMinor(input.amount) || input.amount <= 0) return fail("invalid_amount", 400);
    changes.amount = input.amount;
  }
  if (input.date !== undefined) {
    if (!isValidDay(input.date)) return fail("invalid_date", 400);
    changes.date = input.date;
  }
  if (input.description !== undefined) {
    // Absent, null or blank after the trim: no description (it is optional on a transfer).
    if (input.description !== null && typeof input.description !== "string") return fail("invalid_description", 400);
    const text = input.description?.trim() ?? "";
    if (text.length > DESCRIPTION_MAX) return fail("invalid_description", 400);
    changes.description = text === "" ? null : text;
  }
  if (input.cleared !== undefined) {
    if (typeof input.cleared !== "boolean") return fail("invalid_cleared", 400);
    changes.cleared = input.cleared;
  }
  if (input.estimated !== undefined) {
    if (typeof input.estimated !== "boolean") return fail("invalid_estimated", 400);
    changes.estimated = input.estimated;
  }
  return { ok: true, value: changes };
}

/**
 * The checks that need the two accounts, whatever the request: they exist in the workspace (404, another workspace's
 * included), differ (400 `same_account`) and share a currency (409 `currency_mismatch`, as for the account of an operation).
 */
async function checkAccounts(scope: AccountQueries, input: TransferInput): Promise<Failure | undefined> {
  const [source, target] = [await scope.get(input.sourceAccountId), await scope.get(input.targetAccountId)];
  if (!source || !target) return { error: "account_not_found", status: 404 };
  if (source.id === target.id) return { error: "same_account", status: 400 };
  if (source.currency !== target.currency) return { error: "currency_mismatch", status: 409 };
  return undefined;
}

/**
 * Creates a transfer: both sides, in one transaction. Needs source, target, amount (above 0) and date; the description
 * and the cleared flag are optional (none, not cleared). Returns the transfer with the ids of its two operations.
 */
export function createTransfer(scope: WorkspaceScope, input: Input): Promise<Outcome<TransferView>> {
  const parsed = parse(input);
  if (!parsed.ok) return Promise.resolve(parsed);
  const { sourceAccountId, targetAccountId, amount, date, description, cleared, estimated } = parsed.value;
  // The first missing field names the error, in the order of the form.
  if (sourceAccountId === undefined) return Promise.resolve(fail("invalid_source", 400));
  if (targetAccountId === undefined) return Promise.resolve(fail("invalid_target", 400));
  if (amount === undefined) return Promise.resolve(fail("invalid_amount", 400));
  if (date === undefined) return Promise.resolve(fail("invalid_date", 400));
  const full: TransferInput = { sourceAccountId, targetAccountId, amount, date, description: description ?? null, cleared: cleared ?? false, estimated: confirmed(cleared) ? false : (estimated ?? false) };
  return scope.locked(async (accounts, operations, _categories, _subcategories, _payees, transfers): Promise<Outcome<TransferView>> => {
    const refused = await checkAccounts(accounts, full);
    if (refused) return { ok: false, ...refused };
    // Both sides add their absolute amount to the total that must stay within the safe integers.
    if (!(await staysInRange(accounts, operations, 2 * amount))) return fail("balance_out_of_range", 409);
    const row = await transfers.insert(full);
    return row ? { ok: true, value: row } : fail("account_not_found", 404);
  });
}

/** Changes the given fields of a transfer, on both sides together. A new source or target must be of the same currency (409). */
export function updateTransfer(scope: WorkspaceScope, id: string, input: Input): Promise<Outcome<TransferView>> {
  const parsed = parse(input);
  if (!parsed.ok) return Promise.resolve(parsed);
  if (Object.keys(parsed.value).length === 0) return Promise.resolve(fail("nothing_to_change", 400));
  return scope.locked(async (accounts, operations, _categories, _subcategories, _payees, transfers): Promise<Outcome<TransferView>> => {
    const current = await transfers.get(id);
    if (!current) return fail("transfer_not_found", 404);
    const full: TransferInput = {
      sourceAccountId: current.sourceAccountId,
      targetAccountId: current.targetAccountId,
      amount: current.amount,
      date: current.date,
      description: current.description,
      cleared: current.cleared,
      estimated: current.estimated,
      ...parsed.value,
    };
    // Clearing confirms the amount: the same write drops the flag.
    if (confirmed(parsed.value.cleared)) full.estimated = false;
    const refused = await checkAccounts(accounts, full);
    if (refused) return { ok: false, ...refused };
    if (!(await staysInRange(accounts, operations, 2 * (full.amount - current.amount)))) return fail("balance_out_of_range", 409);
    const row = await transfers.update(id, full);
    return row ? { ok: true, value: row } : fail("transfer_not_found", 404);
  });
}

/** Deletes both sides and the transfer for good. */
export function deleteTransfer(scope: WorkspaceScope, id: string): Promise<Outcome<null>> {
  return scope.locked(async (_accounts, _operations, _categories, _subcategories, _payees, transfers): Promise<Outcome<null>> =>
    (await transfers.remove(id)) ? { ok: true, value: null } : fail("transfer_not_found", 404),
  );
}
