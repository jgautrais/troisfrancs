import { isValidMinor } from "../../shared/money";
import { staysInRange } from "./balance-range";
import type { AccountQueries, CategoryQueries, OperationQueries, OperationInput, OperationView, PayeeQueries, SubcategoryQueries, WorkspaceScope } from "./scoped";
import type { Failure, Outcome } from "./service";
import { isValidDay } from "../../shared/day";

export const DESCRIPTION_MAX = 200;

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

export type OperationFields = { accountId?: unknown; amount?: unknown; date?: unknown; description?: unknown; payeeId?: unknown; cleared?: unknown; estimated?: unknown; categoryId?: unknown; subcategoryId?: unknown };

/** Validates the `cleared` and `estimated` fields shared by operations and transfers; the absent ones stay out of the result. */
export function parseFlags(input: { cleared?: unknown; estimated?: unknown }): Outcome<{ cleared?: boolean; estimated?: boolean }> {
  const flags: { cleared?: boolean; estimated?: boolean } = {};
  if (input.cleared !== undefined) {
    if (typeof input.cleared !== "boolean") return fail("invalid_cleared", 400);
    flags.cleared = input.cleared;
  }
  if (input.estimated !== undefined) {
    if (typeof input.estimated !== "boolean") return fail("invalid_estimated", 400);
    flags.estimated = input.estimated;
  }
  return { ok: true, value: flags };
}

/** Validates the fields that are present; the others stay out of the result. */
export function parseOperationFields(input: OperationFields): Outcome<Partial<OperationInput>> {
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
    // Absent, null or blank after the trim: no description. Only a too long or non-text value is invalid.
    if (input.description !== null && typeof input.description !== "string") return fail("invalid_description", 400);
    const text = input.description?.trim() ?? "";
    if (text.length > DESCRIPTION_MAX) return fail("invalid_description", 400);
    changes.description = text === "" ? null : text;
  }
  if (input.payeeId !== undefined) {
    if (input.payeeId !== null && (typeof input.payeeId !== "string" || input.payeeId === "")) return fail("invalid_payee", 400);
    changes.payeeId = input.payeeId;
  }
  const flags = parseFlags(input);
  if (!flags.ok) return flags;
  Object.assign(changes, flags.value);
  for (const key of ["categoryId", "subcategoryId"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (value !== null && (typeof value !== "string" || value === "")) return fail(key === "categoryId" ? "invalid_category" : "invalid_subcategory", 400);
    changes[key] = value;
  }
  return { ok: true, value: changes };
}

/**
 * Checks the payee asked for: unknown, deleted meanwhile or of another workspace is the same 422 `payee_gone` (the
 * operation itself exists, and nothing tells whether the payee lives elsewhere). Runs under the workspace lock, so a
 * payee cannot be deleted between this check and the write.
 */
export async function checkPayee(payees: PayeeQueries, payeeId: string | null | undefined): Promise<Failure | undefined> {
  if (typeof payeeId === "string" && !(await payees.get(payeeId))) return { error: "payee_gone", status: 422 };
  return undefined;
}

/** Clearing (`cleared: true`) confirms an estimated amount: the flag never survives the write that clears. */
export const confirmed = (cleared: boolean | undefined): boolean => cleared === true;

/** What the operation is filed under once the request is applied. */
export type Filing = { categoryId: string | null; subcategoryId: string | null };

/**
 * Settles the category and subcategory to store, or says why not (422, no write):
 * - `category_gone` / `subcategory_gone`: unknown, deleted meanwhile or of another workspace (the two are not told apart);
 * - `subcategory_mismatch`: the subcategory is not one of the category, or comes without a category (`categoryId: null`).
 * A subcategory alone brings its category; a changed or cleared category clears the subcategory; nothing given keeps the current filing.
 * Returns undefined when the request does not touch the filing.
 */
export async function settleFiling(
  categories: CategoryQueries,
  subcategories: SubcategoryQueries,
  asked: { categoryId?: string | null; subcategoryId?: string | null },
  current: Filing,
): Promise<Outcome<Filing | undefined>> {
  const { categoryId, subcategoryId } = asked;
  if (categoryId === undefined && subcategoryId === undefined) return { ok: true, value: undefined };
  if (typeof categoryId === "string" && !(await categories.get(categoryId))) return fail("category_gone", 422);
  const sub = typeof subcategoryId === "string" ? await subcategories.get(subcategoryId) : undefined;
  if (typeof subcategoryId === "string" && !sub) return fail("subcategory_gone", 422);
  if (categoryId === null) return subcategoryId === undefined || subcategoryId === null ? { ok: true, value: { categoryId: null, subcategoryId: null } } : fail("subcategory_mismatch", 422);
  if (sub) {
    if (categoryId !== undefined && sub.categoryId !== categoryId) return fail("subcategory_mismatch", 422);
    return { ok: true, value: { categoryId: sub.categoryId, subcategoryId: sub.id } };
  }
  const nextCategory = categoryId ?? current.categoryId;
  // Only the subcategory is cleared, or the category changes (its old subcategory belonged to the old one).
  const keepSub = subcategoryId === undefined && nextCategory === current.categoryId;
  return { ok: true, value: { categoryId: nextCategory, subcategoryId: keepSub ? current.subcategoryId : null } };
}

/** The queries an operation write runs with, from `scope.locked`. */
export interface OperationWriteQueries {
  accounts: AccountQueries;
  operations: OperationQueries;
  categories: CategoryQueries;
  subcategories: SubcategoryQueries;
  payees: PayeeQueries;
}

/** Creates an operation from validated fields, under the workspace lock. */
export async function insertChecked(q: OperationWriteQueries, fields: Partial<OperationInput>): Promise<Outcome<OperationView>> {
  const { accountId, amount, date, description, payeeId, cleared, estimated, categoryId, subcategoryId } = fields;
  if (accountId === undefined || amount === undefined || date === undefined) return insertCheckedMissing(fields);
  if (!(await q.accounts.get(accountId))) return fail("account_not_found", 404);
  const gone = await checkPayee(q.payees, payeeId);
  if (gone) return { ok: false, ...gone };
  if (!description && !payeeId) return fail("description_or_payee_required", 422);
  const filing = await settleFiling(q.categories, q.subcategories, { categoryId, subcategoryId }, { categoryId: null, subcategoryId: null });
  if (!filing.ok) return filing;
  if (!(await staysInRange(q.accounts, q.operations, Math.abs(amount)))) return fail("balance_out_of_range", 409);
  const row = await q.operations.insert({ accountId, amount, date, description: description ?? null, payeeId: payeeId ?? null, cleared: cleared ?? false, estimated: confirmed(cleared) ? false : (estimated ?? false), ...filing.value });
  return row ? { ok: true, value: row } : fail("account_not_found", 404);
}

/** Creates an operation on an account of the workspace (an unknown account, or another workspace's, is a 404). */
export function createOperation(scope: WorkspaceScope, input: OperationFields): Promise<Outcome<OperationView>> {
  const parsed = parseOperationFields(input);
  if (!parsed.ok) return Promise.resolve(parsed);
  const { accountId, amount, date } = parsed.value;
  if (accountId === undefined || amount === undefined || date === undefined) return Promise.resolve(insertCheckedMissing(parsed.value));
  return scope.locked((accounts, operations, categories, subcategories, payees) => insertChecked({ accounts, operations, categories, subcategories, payees }, parsed.value));
}

/** The first missing field names the error, in the order of the form. */
const insertCheckedMissing = (f: Partial<OperationInput>): { ok: false } & Failure => {
  const missing = f.amount === undefined ? "invalid_amount" : f.date === undefined ? "invalid_date" : null;
  return missing ? fail(missing, 400) : fail("account_not_found", 404);
};

/** Applies validated changes to an operation, under the workspace lock (409 `transfer_side` for one side of a transfer). */
export async function updateChecked(q: OperationWriteQueries, id: string, parsed: Partial<OperationInput>): Promise<Outcome<OperationView>> {
  const { categoryId, subcategoryId, ...changes } = parsed;
  const { accounts, operations, categories, subcategories, payees } = q;
  const current = await operations.get(id);
  if (!current) return fail("operation_not_found", 404);
  if (current.transfer) return fail("transfer_side", 409);
  const gone = await checkPayee(payees, changes.payeeId);
  if (gone) return { ok: false, ...gone };
  // The state after the change decides, not only the fields received.
  const description = changes.description === undefined ? current.description : changes.description;
  const payeeId = changes.payeeId === undefined ? current.payeeId : changes.payeeId;
  if (!description && !payeeId) return fail("description_or_payee_required", 422);
  const filing = await settleFiling(categories, subcategories, { categoryId, subcategoryId }, current);
  if (!filing.ok) return filing;
  if (filing.value) Object.assign(changes, filing.value);
  if (changes.accountId !== undefined && changes.accountId !== current.accountId) {
    const [from, to] = [await accounts.get(current.accountId), await accounts.get(changes.accountId)];
    if (!to) return fail("account_not_found", 404);
    if (from && from.currency !== to.currency) return fail("currency_mismatch", 409);
  }
  if (changes.amount !== undefined && !(await staysInRange(accounts, operations, Math.abs(changes.amount) - Math.abs(current.amount)))) {
    return fail("balance_out_of_range", 409);
  }
  // Clearing confirms the amount: the same write drops the flag.
  if (confirmed(changes.cleared)) changes.estimated = false;
  const row = await operations.update(id, changes);
  return row ? { ok: true, value: row } : fail("operation_not_found", 404);
}

/** Changes the given fields (409 `transfer_side` for one side of a transfer). Moving to another account is allowed within one currency only (409 `currency_mismatch`). */
export function updateOperation(scope: WorkspaceScope, id: string, input: OperationFields): Promise<Outcome<OperationView>> {
  const parsed = parseOperationFields(input);
  if (!parsed.ok) return Promise.resolve(parsed);
  if (Object.keys(parsed.value).length === 0) return Promise.resolve(fail("nothing_to_change", 400));
  return scope.locked((accounts, operations, categories, subcategories, payees) => updateChecked({ accounts, operations, categories, subcategories, payees }, id, parsed.value));
}

/** Deletes an operation for good (409 `transfer_side` for one side of a transfer). */
export function deleteOperation(scope: WorkspaceScope, id: string): Promise<Outcome<null>> {
  return scope.locked(async (_accounts, operations): Promise<Outcome<null>> => {
    const current = await operations.get(id);
    if (!current) return fail("operation_not_found", 404);
    // One side of a transfer only goes with the other: the transfer endpoints are the way.
    if (current.transfer) return fail("transfer_side", 409);
    return (await operations.remove(id)) ? { ok: true, value: null } : fail("operation_not_found", 404);
  });
}
