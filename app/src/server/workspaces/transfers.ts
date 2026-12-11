import { isValidDay } from "../../shared/day";
import { isValidMinor } from "../../shared/money";
import { staysInRange } from "./balance-range";
import { confirmed, DESCRIPTION_MAX, parseFlags } from "./operations";
import { insertSchedule, parseRule, utcToday, type RuleFields } from "./schedules";
import type { AccountQueries, OperationQueries, TransferInput, TransferQueries, TransferView, WorkspaceScope } from "./scoped";
import { parseObject, type Failure, type Outcome } from "./service";

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

type TransferFields = { sourceAccountId?: unknown; targetAccountId?: unknown; amount?: unknown; date?: unknown; description?: unknown; cleared?: unknown; estimated?: unknown };

const isId = (value: unknown): value is string => typeof value === "string" && value !== "";

/** Validates the fields that are present; the others stay out of the result. */
export function parseTransferFields(input: TransferFields): Outcome<Partial<TransferInput>> {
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
  const flags = parseFlags(input);
  if (!flags.ok) return flags;
  Object.assign(changes, flags.value);
  return { ok: true, value: changes };
}

/**
 * The checks that need the two accounts, whatever the request: they exist in the workspace (404, another workspace's
 * included), differ (400 `same_account`) and share a currency (409 `currency_mismatch`, as for the account of an operation).
 */
export async function checkAccounts(scope: AccountQueries, input: TransferInput): Promise<Failure | undefined> {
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
export function createTransfer(scope: WorkspaceScope, input: TransferFields): Promise<Outcome<TransferView>> {
  const parsed = parseTransferFields(input);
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

/** Applies validated changes to a transfer, on both sides together, under the workspace lock. */
export async function applyTransferUpdate(q: { accounts: AccountQueries; operations: OperationQueries; transfers: TransferQueries }, id: string, changes: Partial<TransferInput>): Promise<Outcome<TransferView>> {
  const { accounts, operations, transfers } = q;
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
    ...changes,
  };
  // Clearing confirms the amount: the same write drops the flag.
  if (confirmed(changes.cleared)) full.estimated = false;
  const refused = await checkAccounts(accounts, full);
  if (refused) return { ok: false, ...refused };
  if (!(await staysInRange(accounts, operations, 2 * (full.amount - current.amount)))) return fail("balance_out_of_range", 409);
  const row = await transfers.update(id, full);
  return row ? { ok: true, value: row } : fail("transfer_not_found", 404);
}

/** Changes the given fields of a transfer, on both sides together. A new source or target must be of the same currency (409). */
export function updateTransfer(scope: WorkspaceScope, id: string, input: TransferFields): Promise<Outcome<TransferView>> {
  const parsed = parseTransferFields(input);
  if (!parsed.ok) return Promise.resolve(parsed);
  if (Object.keys(parsed.value).length === 0) return Promise.resolve(fail("nothing_to_change", 400));
  return scope.locked((accounts, operations, _categories, _subcategories, _payees, transfers) => applyTransferUpdate({ accounts, operations, transfers }, id, parsed.value));
}

/** What a Schedule of Transfers holds, as the request gave it: source, target, absolute amount, optional description. */
export interface TransferContent {
  accountId: string;
  targetAccountId: string;
  amount: number;
  description: string | null;
}

/** The accounts of the content exist, differ and share a currency (404, 400 `same_account`, 409 `currency_mismatch`). */
export async function checkTransferContent(accounts: AccountQueries, c: TransferContent): Promise<Outcome<TransferContent>> {
  const refused = await checkAccounts(accounts, { sourceAccountId: c.accountId, targetAccountId: c.targetAccountId, amount: c.amount, date: "", description: c.description, cleared: false });
  return refused ? { ok: false, ...refused } : { ok: true, value: c };
}

/**
 * Creates a transfer that repeats (`POST /transfers` with a `repeat` object): the fields of a transfer plus the rule.
 * The transfer is the first Occurrence of a Schedule of Transfers and is what comes back.
 */
export function createRepeatedTransfer(scope: WorkspaceScope, input: TransferFields & { repeat?: unknown }, today = utcToday()): Promise<Outcome<TransferView>> {
  const { repeat, ...fields } = input;
  const ruleFields = parseObject(repeat, "invalid_repeat");
  if (!ruleFields.ok) return Promise.resolve(ruleFields);
  const parsed = parseTransferFields(fields);
  if (!parsed.ok) return Promise.resolve(parsed);
  const { sourceAccountId, targetAccountId, amount, date, description, cleared, estimated: own } = parsed.value;
  if (sourceAccountId === undefined) return Promise.resolve(fail("invalid_source", 400));
  if (targetAccountId === undefined) return Promise.resolve(fail("invalid_target", 400));
  if (amount === undefined) return Promise.resolve(fail("invalid_amount", 400));
  if (date === undefined) return Promise.resolve(fail("invalid_date", 400));
  const { frequency, interval, endDate, occurrences, estimated } = ruleFields.value as RuleFields;
  const rule = parseRule({ frequency, interval, endDate, occurrences, estimated: estimated ?? own }, date);
  if (!rule.ok) return Promise.resolve(rule);
  return scope.locked(async (accounts, operations, _c, _s, _p, transfers, schedules): Promise<Outcome<TransferView>> => {
    const filed = await checkTransferContent(accounts, { accountId: sourceAccountId, targetAccountId, amount, description: description ?? null });
    if (!filed.ok) return filed;
    const made = await insertSchedule({ accounts, operations, schedules }, { ...filed.value, payeeId: null, categoryId: null, subcategoryId: null }, date, rule.value, today);
    if (!made.ok) return made;
    const first = await operations.getOccurrence(made.value.schedule.id, date);
    if (!first?.transfer) return fail("transfer_not_found", 404);
    // Clearing confirms the amount; otherwise the transfer keeps the flag it was given.
    const changes: Partial<TransferInput> | undefined = cleared ? { cleared: true } : own !== undefined && own !== first.estimated ? { estimated: own } : undefined;
    if (changes) return applyTransferUpdate({ accounts, operations, transfers }, first.transfer.id, changes);
    const row = await transfers.get(first.transfer.id);
    return row ? { ok: true, value: row } : fail("transfer_not_found", 404);
  });
}
