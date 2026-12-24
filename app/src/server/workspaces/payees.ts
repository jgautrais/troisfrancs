import { parseOperationFields, settleFiling } from "./operations";
import type { PayeeCounts, PayeeView, ScopeQueries, WorkspaceScope } from "./scoped";
import type { Failure, Outcome } from "./service";

export const PAYEES_MAX = 1000;
export const PAYEE_NAME_MAX = 100;

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

export interface PayeeNode extends PayeeView, PayeeCounts {
  /** Recurrences that carry the payee, ended ones included. */
  scheduleCount: number;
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
 * orders, the interface never re-sorts), each with its operation and recurrence counts, and the operations without payee: four queries, whatever the size.
 */
export async function listPayees(scope: WorkspaceScope): Promise<{ payees: PayeeNode[]; noPayeeCount: number }> {
  const [payees, counts, scheduleCounts, noPayeeCount] = await Promise.all([
    scope.payees.list(),
    scope.operations.payeeCounts(),
    scope.schedules.payeeCounts(),
    scope.operations.countWithoutPayee(),
  ]);
  return { payees: payees.map((p) => ({ ...p, ...(counts.get(p.id) ?? NO_OPERATIONS), scheduleCount: scheduleCounts.get(p.id) ?? 0 })), noPayeeCount };
}

/** A payee with its counts, read through the queries of the caller's transaction. */
async function withCounts({ operations, schedules }: Pick<ScopeQueries, "operations" | "schedules">, row: PayeeView): Promise<PayeeNode> {
  const counts = (await operations.payeeCounts(row.id)).get(row.id) ?? NO_OPERATIONS;
  return { ...row, ...counts, scheduleCount: (await schedules.payeeCounts(row.id)).get(row.id) ?? 0 };
}

export function createPayee(scope: WorkspaceScope, input: { name?: unknown }): Promise<Outcome<PayeeNode>> {
  const name = cleanPayeeName(input.name);
  if (!name) return Promise.resolve(fail("invalid_name", 400));
  return scope.locked(async ({ payees }): Promise<Outcome<PayeeNode>> => {
    if ((await payees.count()) >= PAYEES_MAX) return fail("limit_reached", 409);
    const row = await payees.insert({ name });
    return row === "name_taken" ? fail("name_taken", 409) : { ok: true, value: { ...row, ...NO_OPERATIONS, scheduleCount: 0 } };
  });
}

/**
 * Renames a payee, sets its default category and/or whether one is offered: an absent field is unchanged, and a request with none is refused.
 * The default follows the filing rules of an operation (`settleFiling`). Setting one offers it again later (once cleared),
 * unless the request says otherwise. Changing the case or accents of its own name is allowed.
 */
export function updatePayee(
  scope: WorkspaceScope,
  id: string,
  input: { name?: unknown; defaultCategoryId?: unknown; defaultSubcategoryId?: unknown; defaultCategoryOffer?: unknown },
): Promise<Outcome<PayeeNode>> {
  const name = input.name === undefined ? undefined : cleanPayeeName(input.name);
  if (name === null) return Promise.resolve(fail("invalid_name", 400));
  const asked = parseOperationFields({ categoryId: input.defaultCategoryId, subcategoryId: input.defaultSubcategoryId });
  if (!asked.ok) return Promise.resolve(asked);
  const offer = input.defaultCategoryOffer;
  if (offer !== undefined && typeof offer !== "boolean") return Promise.resolve(fail("invalid_default_category_offer", 400));
  if (name === undefined && offer === undefined && Object.keys(asked.value).length === 0) return Promise.resolve(fail("nothing_to_change", 400));
  return scope.locked(async (queries): Promise<Outcome<PayeeNode>> => {
    const current = await queries.payees.get(id);
    if (!current) return fail("payee_not_found", 404);
    const filing = await settleFiling(queries.categories, queries.subcategories, asked.value, { categoryId: current.defaultCategoryId, subcategoryId: current.defaultSubcategoryId });
    if (!filing.ok) return filing;
    const settingDefault = Boolean(asked.value.categoryId || asked.value.subcategoryId);
    const row = await queries.payees.update(id, {
      name,
      defaultCategoryOffer: offer ?? (settingDefault ? true : undefined),
      ...(filing.value && { defaultCategoryId: filing.value.categoryId, defaultSubcategoryId: filing.value.subcategoryId }),
    });
    if (row === undefined) return fail("payee_not_found", 404);
    if (row === "name_taken") return fail("name_taken", 409);
    return { ok: true, value: await withCounts(queries, row) };
  });
}

/**
 * Merges a payee into another (`into`): its operations and recurrences move, only their payee changes, then it is deleted.
 * One transaction under the lock of the workspace; answers the payee that is kept, with its counts.
 */
export function mergePayee(scope: WorkspaceScope, id: string, input: { into?: unknown }): Promise<Outcome<PayeeNode>> {
  const { into } = input;
  if (typeof into !== "string" || into === "") return Promise.resolve(fail("invalid_target", 400));
  return scope.locked(async (queries): Promise<Outcome<PayeeNode>> => {
    const { operations, payees, schedules } = queries;
    const source = await payees.get(id);
    const target = await payees.get(into);
    if (!source || !target) return fail("payee_not_found", 404);
    if (source.id === target.id) return fail("same_payee", 422);
    await operations.movePayee(source.id, target.id);
    await schedules.movePayee(source.id, target.id);
    // Nothing points at it any more: the triggers of the deletion have no name to copy.
    await payees.remove(source.id);
    return { ok: true, value: await withCounts(queries, target) };
  });
}

/** Deletes a payee for good; its operations stay without payee. Answers the counts the confirmation announced. */
export function deletePayee(scope: WorkspaceScope, id: string): Promise<Outcome<PayeeCounts>> {
  return scope.locked(async ({ operations, payees, schedules }): Promise<Outcome<PayeeCounts>> => {
    if (!(await payees.get(id))) return fail("payee_not_found", 404);
    // A Schedule identified by this payee alone would be left with neither description nor payee (as an operation would).
    if ((await schedules.countNamedByPayeeOnly(id)) > 0) return fail("payee_used_by_schedule", 422);
    const counts = (await operations.payeeCounts(id)).get(id) ?? NO_OPERATIONS;
    await payees.remove(id);
    return { ok: true, value: counts };
  });
}
