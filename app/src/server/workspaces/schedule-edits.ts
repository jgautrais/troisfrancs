import { addDays, isValidDay } from "../../shared/day";
import { firstOpenSlot, horizonOf, isSettled, slotsUntil } from "../../shared/recurrence";
import { staysInRange } from "./balance-range";
import { deleteOperation, parseOperationFields, updateChecked, insertChecked, type OperationWriteQueries } from "./operations";
import { checkScheduleContent, parseRule, SLOTS_MAX, utcToday, type RuleFields } from "./schedules";
import { applyTransferUpdate, checkTransferContent, parseTransferFields } from "./transfers";
import type { OccurrenceContent, OccurrenceRow, OperationInput, OperationView, ScheduleQueries, ScheduleView, TransferInput, TransferQueries, TransferView, WorkspaceScope } from "./scoped";
import { parseObject, type Failure, type Outcome } from "./service";

/**
 * Editing and deleting Occurrences. The scope of a write on an Occurrence:
 * - `occurrence` (the default): that Occurrence only; a change makes it an exception, a deletion remembers its slot;
 * - `following`: from an open Occurrence on, the Schedule is split (the old one ends the day before);
 * - `upcoming`: from a Settled Occurrence, the split falls on the first Occurrence that is not Settled.
 * Settled means dated before the `today` the browser sends, or Cleared: nothing done through a Schedule reaches one.
 */
export const SCOPES = ["occurrence", "following", "upcoming"] as const;
export type Scope = (typeof SCOPES)[number];

type Queries = OperationWriteQueries & { schedules: ScheduleQueries; transfers: TransferQueries };

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

/** Thrown inside the transaction to undo what was written, once a check that needs the writes fails. */
class Rollback extends Error {
  constructor(readonly failure: { ok: false } & Failure) {
    super(failure.error);
  }
}

/** Runs `fn` under the workspace lock; a failed outcome rolls the whole transaction back (a plain return would commit it). */
function transact<T>(scope: WorkspaceScope, fn: (q: Queries) => Promise<Outcome<T>>): Promise<Outcome<T>> {
  return scope
    .locked(async (accounts, operations, categories, subcategories, payees, transfers, schedules) => {
      const out = await fn({ accounts, operations, categories, subcategories, payees, schedules, transfers });
      if (!out.ok) throw new Rollback(out);
      return out;
    })
    .catch((e) => {
      if (e instanceof Rollback) return e.failure;
      throw e;
    });
}

/** The scope asked for: undefined when absent, 422 `invalid_scope` for anything else. */
function parseScope(raw: unknown): Outcome<Scope | undefined> {
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== "string" || !(SCOPES as readonly string[]).includes(raw)) return fail("invalid_scope", 422);
  return { ok: true, value: raw as Scope };
}

/** The user's today, sent with a write that carries a scope (the server does not know it): 400 `invalid_today` when it is not a date. */
function parseToday(raw: unknown): Outcome<string> {
  return isValidDay(raw) ? { ok: true, value: raw } : fail("invalid_today", 400);
}

const contentOf = (o: OperationView | ScheduleView): OccurrenceContent => ({
  accountId: o.accountId,
  ...("targetAccountId" in o ? { targetAccountId: o.targetAccountId } : {}),
  amount: o.amount,
  description: o.description,
  payeeId: o.payeeId,
  categoryId: o.categoryId,
  subcategoryId: o.subcategoryId,
});

const CONTENT_KEYS = ["accountId", "targetAccountId", "amount", "description", "payeeId", "categoryId", "subcategoryId"] as const;

type Split = { schedule: ScheduleView; created: number; removed: number; detached: number };

interface SplitRequest {
  /** What the new Schedule receives, over `base`. For a Transfer: `accountId` is the source, `amount` is absolute. */
  content: Partial<OperationInput> & { targetAccountId?: string };
  base: OccurrenceContent;
  /** The new first slot; the cut itself when absent. */
  startDate?: string;
  rule: RuleFields;
  /** The Occurrence the user edited, which becomes the first of the new Schedule (`id`: its operation, its source side for a Transfer). */
  edited?: { id: string; transferId?: string; cleared?: boolean };
}

/**
 * Splits `old` on `cutSlot`: the Occurrences from there on follow the new content and rule.
 * - Content only: the old Schedule ends the day before, a new one takes the Occurrences from the cut (exceptions and
 *   skipped slots included) and the open ones that are not exceptions get the new content. Cut on the first slot: the
 *   Schedule itself is changed.
 * - New frequency, interval or start Date: the open exceptions from the cut become ordinary operations, the other open
 *   Occurrences are deleted and created again under the new rule; skipped slots are kept (the new Schedule inherits those
 *   from the cut), so a deleted date is never created again, even when the new rule falls on it.
 * The new Schedule keeps the anchor day of the old one, unless the start Date moves.
 * Settled Occurrences are never touched.
 */
async function splitSchedule(q: Queries, old: ScheduleView, cutSlot: string, req: SplitRequest, today: string, serverToday: string): Promise<Outcome<Split>> {
  const { content } = req;
  const merged: OccurrenceContent = { ...req.base };
  for (const key of CONTENT_KEYS) if (content[key] !== undefined) (merged as Record<string, unknown>)[key] = content[key];
  // As on an operation: a new category without subcategory drops the old subcategory.
  if (content.categoryId !== undefined && content.subcategoryId === undefined && content.categoryId !== req.base.categoryId) merged.subcategoryId = null;
  if (merged.categoryId === null && content.subcategoryId === undefined) merged.subcategoryId = null;

  const startDate = req.startDate ?? cutSlot;
  const startMoved = startDate !== cutSlot;
  if (startMoved && startDate < today) return fail("start_in_past", 422);
  // Estimated is the default of the Occurrences: the one asked for in `repeat`, else the one of the edited form, else the Schedule's.
  const ruleIn: RuleFields = { ...req.rule, frequency: req.rule.frequency ?? old.frequency, interval: req.rule.interval ?? old.interval, estimated: req.rule.estimated ?? content.estimated ?? old.estimated };
  if (req.rule.endDate === undefined && req.rule.occurrences === undefined) ruleIn.endDate = old.endDate;
  const rule = parseRule(ruleIn, startDate);
  if (!rule.ok) return rule;
  const ruleChanged = startMoved || rule.value.frequency !== old.frequency || rule.value.interval !== old.interval;
  const anchorDay = startMoved ? Number(startDate.slice(8, 10)) : old.anchorDay;

  const isTransfer = merged.targetAccountId != null;
  let filed: Outcome<Awaited<ReturnType<typeof checkScheduleContent>> extends Outcome<infer V> ? V : never>;
  if (isTransfer) {
    const t = await checkTransferContent(q.accounts, { accountId: merged.accountId, targetAccountId: merged.targetAccountId as string, amount: merged.amount, description: merged.description ?? null });
    filed = t.ok ? { ok: true, value: { ...t.value, payeeId: null, categoryId: null, subcategoryId: null } } : t;
  } else filed = await checkScheduleContent(q.accounts, q.categories, q.subcategories, q.payees, merged);
  if (!filed.ok) return filed;
  if (!isTransfer && merged.accountId !== old.accountId) {
    const [from, to] = [await q.accounts.get(old.accountId), await q.accounts.get(merged.accountId)];
    if (from && to && from.currency !== to.currency) return fail("currency_mismatch", 409);
  }
  const target = { ...filed.value, startDate, anchorDay, ...rule.value };
  const slots = slotsUntil({ start: startDate, frequency: target.frequency, interval: target.interval, end: target.endDate, anchorDay }, horizonOf(serverToday));
  if (slots.length === 0) return fail("start_beyond_horizon", 422);
  if (slots.length > SLOTS_MAX) return fail("too_many_occurrences", 422);

  const inPlace = cutSlot <= old.startDate;
  let removed = 0;
  let detached = 0;
  // The edited Occurrence keeps its row (and its id) through a new rule: it leaves the Schedule while the others are cleared away.
  if (req.edited && ruleChanged) await q.schedules.attach(req.edited.id, null);
  const clearAway = async () => {
    removed += await q.schedules.removeOpen(old.id, { fromSlot: cutSlot, today, exceptions: false });
    detached += await q.schedules.detachOpenExceptions(old.id, { fromSlot: cutSlot, today });
  };

  let next: ScheduleView | undefined;
  if (inPlace) {
    if (ruleChanged) await clearAway();
    next = await q.schedules.update(old.id, target);
  } else {
    await q.schedules.update(old.id, { endDate: addDays(cutSlot, -1) });
    next = await q.schedules.insert(target);
    if (!next) return fail("account_not_found", 404);
    if (ruleChanged) {
      await clearAway();
      // A deleted date is never created again, whatever the new rule: the new Schedule inherits the skipped slots.
      await q.schedules.moveSkipped(old.id, next.id, cutSlot);
    } else await q.schedules.move(old.id, next.id, cutSlot);
  }
  if (!next) return fail("schedule_not_found", 404);

  if (!ruleChanged) {
    await q.schedules.applyContent(next.id, { fromSlot: cutSlot, today }, { ...merged, estimated: next.estimated });
    // An end brought forward: what lies beyond it goes (the open exceptions become ordinary operations).
    if (next.endDate !== null) {
      const beyond = addDays(next.endDate, 1);
      removed += await q.schedules.removeOpen(next.id, { fromSlot: beyond, today, exceptions: false });
      detached += await q.schedules.detachOpenExceptions(next.id, { fromSlot: beyond, today });
    }
  }
  if (req.edited) {
    const confirmedNow = req.edited.cleared === true;
    const estimated = confirmedNow ? false : next.estimated;
    let edited: { date: string } | undefined;
    if (req.edited.transferId) {
      const wrote = await applyTransferUpdate(q, req.edited.transferId, {
        sourceAccountId: merged.accountId,
        targetAccountId: merged.targetAccountId as string,
        amount: merged.amount,
        description: merged.description ?? null,
        estimated,
        ...(ruleChanged ? { date: startDate } : {}),
        ...(req.edited.cleared === undefined ? {} : { cleared: req.edited.cleared }),
      });
      if (!wrote.ok) return wrote;
      edited = wrote.value;
    } else edited = await q.operations.update(req.edited.id, { ...merged, estimated, ...(ruleChanged ? { date: startDate } : {}), ...(req.edited.cleared === undefined ? {} : { cleared: req.edited.cleared }) });
    if (!edited) return fail("operation_not_found", 404);
    if (ruleChanged) {
      if ((await q.schedules.occurrences(next.id)).some((o) => o.slot === startDate)) return fail("slot_taken", 409);
      await q.schedules.attach(req.edited.id, { scheduleId: next.id, slot: startDate, exception: false });
    } else {
      // Moved on its own earlier (an exception by its Date): it stays one.
      await q.schedules.attach(req.edited.id, { scheduleId: next.id, slot: cutSlot, exception: edited.date !== cutSlot });
    }
  }

  const missing = await q.schedules.missingSlots(next.id, slots);
  if (missing.length > 0 && !(await staysInRange(q.accounts, q.operations, Math.abs(next.amount) * missing.length))) return fail("balance_out_of_range", 409);
  const created = await q.schedules.materialize(next.id, missing);
  return { ok: true, value: { schedule: next, created, removed, detached } };
}

/** Counts of the open Occurrences of a Schedule from a slot: how many, and how many of them are exceptions. */
function countOpenFrom(rows: { date: string; slot: string; cleared: boolean; exception: boolean }[], from: string, today: string) {
  const open = rows.filter((r) => r.slot >= from && !isSettled(r, today));
  return { count: open.length, exceptions: open.filter((r) => r.exception).length };
}

/**
 * What each scope of a write would reach, for the confirmation of the dialog (`GET /operations/:id/scopes?today=`).
 * `count` includes the Occurrence itself when it is open, and the exceptions; `exceptions` says how many of them are.
 * An edit keeps the exceptions (content change) or detaches them (new frequency, interval or start Date); a deletion removes them.
 * `following` is null for a Settled Occurrence, `upcoming` for an open one (or when none is open).
 * `schedule`: what deleting the whole Schedule deletes (open ones) and keeps, detached (`settled`).
 */
export interface ScopeCounts {
  settled: boolean;
  scheduleId: string;
  slot: string;
  occurrence: { count: 1 };
  following: { count: number; exceptions: number } | null;
  upcoming: { count: number; exceptions: number; from: string } | null;
  schedule: { count: number; exceptions: number; settled: number };
}

type CountsOf = Pick<ScopeCounts, "upcoming" | "schedule">;

function scopeCountsOf(rows: OccurrenceRow[], today: string): CountsOf {
  const from = firstOpenSlot(rows, today);
  const all = countOpenFrom(rows, "0001-01-01", today);
  return {
    upcoming: from === undefined ? null : { ...countOpenFrom(rows, from, today), from },
    schedule: { ...all, settled: rows.length - all.count },
  };
}

export async function occurrenceScopes(scope: WorkspaceScope, id: string, todayRaw: unknown): Promise<Outcome<ScopeCounts>> {
  const today = parseToday(todayRaw);
  if (!today.ok) return today;
  const op = await scope.operations.get(id);
  if (!op) return fail("operation_not_found", 404);
  if (!op.scheduleId || !op.slot) return fail("scope_not_applicable", 422);
  const settled = isSettled(op, today.value);
  const rows = await scope.schedules.occurrences(op.scheduleId);
  const { upcoming, schedule } = scopeCountsOf(rows, today.value);
  return {
    ok: true,
    value: {
      settled,
      scheduleId: op.scheduleId,
      slot: op.slot,
      occurrence: { count: 1 },
      following: settled ? null : countOpenFrom(rows, op.slot, today.value),
      upcoming: settled ? upcoming : null,
      schedule,
    },
  };
}

export async function scheduleScopes(scope: WorkspaceScope, id: string, todayRaw: unknown): Promise<Outcome<CountsOf>> {
  const today = parseToday(todayRaw);
  if (!today.ok) return today;
  if (!(await scope.schedules.get(id))) return fail("schedule_not_found", 404);
  return { ok: true, value: scopeCountsOf(await scope.schedules.occurrences(id), today.value) };
}

/** A Schedule of the Recurrences page: its rule, what it holds at `today`, and the names of what it points to. */
export type ScheduleListing = ScheduleView & {
  /** Date of the first Occurrence that is not Settled; null when none is left (the rule is ended). */
  nextDate: string | null;
  /** Open Occurrences, and how many of them are exceptions. */
  upcoming: number;
  exceptions: number;
  /** Occurrences kept whatever happens to the rule (dated before today, or Cleared). */
  settled: number;
  payeeName: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
};

/**
 * `GET /schedules?today=`: every Schedule of the workspace, oldest start first, with the next date and the counts the
 * page shows. Without `today` the plain list (`listSchedules`) is what the route answers.
 */
export async function listSchedulesAt(scope: WorkspaceScope, todayRaw: unknown): Promise<Outcome<ScheduleListing[]>> {
  const today = parseToday(todayRaw);
  if (!today.ok) return today;
  const [schedules, payees, categories, subcategories] = await Promise.all([scope.schedules.list(), scope.payees.list(), scope.categories.list(), scope.subcategories.list()]);
  const names = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.id, r.name]));
  const [payeeNames, categoryNames, subcategoryNames] = [names(payees), names(categories), names(subcategories)];
  const tallies = new Map((await scope.schedules.tallyOccurrences(today.value)).map((t) => [t.scheduleId, t]));
  const out: ScheduleListing[] = [];
  for (const s of schedules) {
    const tally = tallies.get(s.id);
    out.push({
      ...s,
      nextDate: tally?.nextDate ?? null,
      upcoming: tally?.upcoming ?? 0,
      exceptions: tally?.exceptions ?? 0,
      settled: tally?.settled ?? 0,
      payeeName: s.payeeId ? (payeeNames.get(s.payeeId) ?? null) : null,
      categoryName: s.categoryId ? (categoryNames.get(s.categoryId) ?? null) : null,
      subcategoryName: s.subcategoryId ? (subcategoryNames.get(s.subcategoryId) ?? null) : null,
    });
  }
  return { ok: true, value: out };
}

type EditBody = Record<string, unknown>;

/** Whether the request changes something of the Occurrence other than Cleared: that is what makes an exception. */
const changesContent = (before: OperationView, after: OperationView) =>
  before.date !== after.date || CONTENT_KEYS.some((k) => k !== "targetAccountId" && before[k] !== after[k]) || (before.estimated !== after.estimated && !(after.cleared && !before.cleared));

/**
 * `PATCH /operations/:id`, with or without a scope. For an ordinary operation (no Schedule) a scope is a 422
 * `scope_not_applicable`. For an Occurrence the scope defaults to `occurrence`; `following` and `upcoming` need `today`
 * and may carry `repeat` (frequency, interval, endDate or occurrences, estimated). Answers the operation, and with
 * `following` or `upcoming` also `schedule` (the Schedule the operation now follows, a new one after a split).
 */
export async function editOperation(scope: WorkspaceScope, id: string, input: EditBody, serverToday = utcToday()): Promise<Outcome<OperationView & { schedule?: ScheduleView }>> {
  const { scope: rawScope, today: rawToday, repeat, ...fields } = input;
  const asked = parseScope(rawScope);
  if (!asked.ok) return asked;
  const parsed = parseOperationFields(fields);
  if (!parsed.ok) return parsed;
  if (repeat !== undefined) {
    const object = parseObject(repeat, "invalid_repeat");
    if (!object.ok) return object;
  }
  if (Object.keys(parsed.value).length === 0 && repeat === undefined) return fail("nothing_to_change", 400);
  const peek = await scope.operations.get(id);
  if (!peek) return fail("operation_not_found", 404);
  if (!peek.scheduleId) {
    if (asked.value !== undefined) return fail("scope_not_applicable", 422);
    return transact(scope, (q) => updateChecked(q, id, parsed.value));
  }
  if (peek.transfer) return fail("transfer_side", 409);
  const mode = asked.value ?? "occurrence";
  if (mode === "occurrence") {
    return transact(scope, async (q) => {
      const before = await q.operations.get(id);
      if (!before) return fail("operation_not_found", 404);
      const out = await updateChecked(q, id, parsed.value);
      if (!out.ok || !before.scheduleId || !before.slot || before.exception || !changesContent(before, out.value)) return out;
      await q.schedules.attach(id, { scheduleId: before.scheduleId, slot: before.slot, exception: true });
      return { ok: true, value: { ...out.value, exception: true } };
    });
  }
  const today = parseToday(rawToday);
  if (!today.ok) return today;
  return transact(scope, async (q) => {
    const op = await q.operations.get(id);
    if (!op?.scheduleId || !op.slot) return fail("operation_not_found", 404);
    const settled = isSettled(op, today.value);
    if (mode === "following" && settled) return fail("scope_not_applicable", 422);
    if (mode === "upcoming" && !settled) return fail("scope_not_applicable", 422);
    const old = await q.schedules.get(op.scheduleId);
    if (!old) return fail("schedule_not_found", 404);
    const rule = (repeat ?? {}) as RuleFields;
    let out: Outcome<Split>;
    if (mode === "following") {
      // The Date of the form is the Occurrence's own unless it moves: then the Schedule starts there.
      const moved = parsed.value.date !== undefined && parsed.value.date !== op.date;
      const { date: _date, cleared, ...content } = parsed.value;
      out = await splitSchedule(q, old, op.slot, { content, base: contentOf(op), startDate: moved ? parsed.value.date : undefined, rule, edited: { id, cleared } }, today.value, serverToday);
    } else {
      const from = firstOpenSlot(await q.schedules.occurrences(old.id), today.value);
      if (from === undefined) return fail("no_upcoming_occurrence", 422);
      const { date: _date, cleared: _cleared, ...content } = parsed.value;
      out = await splitSchedule(q, old, from, { content, base: contentOf(old), rule }, today.value, serverToday);
    }
    if (!out.ok) return out;
    const row = await q.operations.get(id);
    return row ? { ok: true, value: { ...row, schedule: out.value.schedule } } : fail("operation_not_found", 404);
  });
}

/**
 * `PATCH /schedules/:id`: the "upcoming occurrences" of a Schedule (what the Recurrences page edits). Same fields as
 * `POST /schedules` (content, `startDate`, `frequency`, `interval`, `endDate` or `occurrences`, `estimated`), all
 * optional, and `today`. The split falls on the first Occurrence that is not Settled (422 `no_upcoming_occurrence` when
 * there is none); `startDate` is the new first slot. Answers the Schedule that holds the upcoming Occurrences now
 * (a new one after a split), and how many Occurrences were created, deleted and detached.
 */
export async function updateSchedule(scope: WorkspaceScope, id: string, input: EditBody, serverToday = utcToday()): Promise<Outcome<Split>> {
  const { today: rawToday, startDate, frequency, interval, endDate, occurrences, estimated, ...fields } = input;
  const today = parseToday(rawToday);
  if (!today.ok) return today;
  if (startDate !== undefined && !isValidDay(startDate)) return fail("invalid_date", 400);
  const rule = { frequency, interval, endDate, occurrences, estimated };
  return transact(scope, async (q) => {
    const old = await q.schedules.get(id);
    if (!old) return fail("schedule_not_found", 404);
    // A Schedule of Transfers takes the fields of a transfer (`sourceAccountId`, `targetAccountId`, absolute `amount`, `description`).
    const parsed = old.targetAccountId === null ? parseOperationFields(fields) : transferContent(fields);
    if (!parsed.ok) return parsed;
    if (Object.keys(parsed.value).length === 0 && Object.values(rule).every((v) => v === undefined) && startDate === undefined) return fail("nothing_to_change", 400);
    const from = firstOpenSlot(await q.schedules.occurrences(id), today.value);
    if (from === undefined) return fail("no_upcoming_occurrence", 422);
    const { date: _date, cleared: _cleared, ...content } = parsed.value;
    return splitSchedule(q, old, from, { content, base: contentOf(old), startDate: startDate as string | undefined, rule }, today.value, serverToday);
  });
}

type TransferContentChanges = Partial<OperationInput> & { targetAccountId?: string };

/** The fields of a transfer as the content of a Schedule of Transfers: `sourceAccountId` is the `accountId` of the content. */
function transferContent(fields: EditBody): Outcome<TransferContentChanges> {
  const { cleared: _cleared, date, ...rest } = fields;
  const parsed = parseTransferFields({ ...rest, date });
  if (!parsed.ok) return parsed;
  const { sourceAccountId, targetAccountId, amount, description, estimated, date: d } = parsed.value;
  const out: TransferContentChanges = {};
  if (sourceAccountId !== undefined) out.accountId = sourceAccountId;
  if (targetAccountId !== undefined) out.targetAccountId = targetAccountId;
  if (amount !== undefined) out.amount = amount;
  if (description !== undefined) out.description = description;
  if (estimated !== undefined) out.estimated = estimated;
  if (d !== undefined) out.date = d;
  return { ok: true, value: out };
}

/** Whether the request changes something of the Transfer other than Cleared: that is what makes an exception. */
const transferChanged = (a: TransferView, b: TransferView) =>
  a.date !== b.date || a.sourceAccountId !== b.sourceAccountId || a.targetAccountId !== b.targetAccountId || a.amount !== b.amount || a.description !== b.description || (a.estimated !== b.estimated && !(b.cleared && !a.cleared));

const transferContentOf = (t: TransferView): OccurrenceContent => ({
  accountId: t.sourceAccountId,
  targetAccountId: t.targetAccountId,
  amount: t.amount,
  description: t.description,
  payeeId: null,
  categoryId: null,
  subcategoryId: null,
});

/**
 * `PATCH /transfers/:id`, with or without a scope: as `editOperation` for a Transfer, which is always written as a
 * whole. An ordinary transfer with a scope is a 422 `scope_not_applicable`. Answers the transfer, and with `following`
 * or `upcoming` also `schedule`.
 */
export async function editTransfer(scope: WorkspaceScope, id: string, input: EditBody, serverToday = utcToday()): Promise<Outcome<TransferView & { schedule?: ScheduleView }>> {
  const { scope: rawScope, today: rawToday, repeat, ...fields } = input;
  const asked = parseScope(rawScope);
  if (!asked.ok) return asked;
  const parsed = parseTransferFields(fields);
  if (!parsed.ok) return parsed;
  if (repeat !== undefined) {
    const object = parseObject(repeat, "invalid_repeat");
    if (!object.ok) return object;
  }
  if (Object.keys(parsed.value).length === 0 && repeat === undefined) return fail("nothing_to_change", 400);
  const peek = await scope.transfers.get(id);
  if (!peek) return fail("transfer_not_found", 404);
  if (!peek.scheduleId) {
    if (asked.value !== undefined) return fail("scope_not_applicable", 422);
    return transact(scope, (q) => applyTransferUpdate(q, id, parsed.value));
  }
  const mode = asked.value ?? "occurrence";
  if (mode === "occurrence") {
    return transact(scope, async (q) => {
      const before = await q.transfers.get(id);
      if (!before) return fail("transfer_not_found", 404);
      const out = await applyTransferUpdate(q, id, parsed.value);
      if (!out.ok || !before.scheduleId || !before.slot || before.exception || !transferChanged(before, out.value)) return out;
      await q.schedules.attach(before.sourceOperationId, { scheduleId: before.scheduleId, slot: before.slot, exception: true });
      return { ok: true, value: { ...out.value, exception: true } };
    });
  }
  const today = parseToday(rawToday);
  if (!today.ok) return today;
  return transact(scope, async (q) => {
    const t = await q.transfers.get(id);
    if (!t?.scheduleId || !t.slot) return fail("transfer_not_found", 404);
    const settled = isSettled(t, today.value);
    if (mode === "following" && settled) return fail("scope_not_applicable", 422);
    if (mode === "upcoming" && !settled) return fail("scope_not_applicable", 422);
    const old = await q.schedules.get(t.scheduleId);
    if (!old) return fail("schedule_not_found", 404);
    const rule = (repeat ?? {}) as RuleFields;
    let out: Outcome<Split>;
    if (mode === "following") {
      const moved = parsed.value.date !== undefined && parsed.value.date !== t.date;
      const { date: _date, cleared, sourceAccountId, ...rest } = parsed.value;
      const content = { ...rest, ...(sourceAccountId === undefined ? {} : { accountId: sourceAccountId }) } as TransferContentChanges;
      out = await splitSchedule(q, old, t.slot, { content, base: transferContentOf(t), startDate: moved ? parsed.value.date : undefined, rule, edited: { id: t.sourceOperationId, transferId: id, cleared } }, today.value, serverToday);
    } else {
      const from = firstOpenSlot(await q.schedules.occurrences(old.id), today.value);
      if (from === undefined) return fail("no_upcoming_occurrence", 422);
      const { date: _date, cleared: _cleared, sourceAccountId, ...rest } = parsed.value;
      const content = { ...rest, ...(sourceAccountId === undefined ? {} : { accountId: sourceAccountId }) } as TransferContentChanges;
      out = await splitSchedule(q, old, from, { content, base: contentOf(old), rule }, today.value, serverToday);
    }
    if (!out.ok) return out;
    const row = await q.transfers.get(id);
    return row ? { ok: true, value: { ...row, schedule: out.value.schedule } } : fail("transfer_not_found", 404);
  });
}

/** Ends the Schedule the day before `cutSlot` and deletes its open Occurrences from there, exceptions included; from its first slot on, the Schedule goes. */
async function endFrom(q: Queries, old: ScheduleView, cutSlot: string, today: string) {
  const deleted = await q.schedules.removeOpen(old.id, { fromSlot: cutSlot, today, exceptions: true });
  await q.schedules.dropSkipped(old.id, cutSlot);
  if (cutSlot <= old.startDate) {
    const detached = await q.schedules.detachAll(old.id);
    await q.schedules.remove(old.id);
    return { deleted, detached, scheduleDeleted: true };
  }
  await q.schedules.update(old.id, { endDate: addDays(cutSlot, -1) });
  return { deleted, detached: 0, scheduleDeleted: false };
}

export interface Deleted {
  deleted: number;
  /** Settled Occurrences that became ordinary operations (the Schedule went). */
  detached: number;
  scheduleId: string | null;
  scheduleDeleted: boolean;
}

/**
 * `DELETE /operations/:id`, with or without a scope (`?scope=&today=`). An ordinary operation answers null, and 422
 * `scope_not_applicable` when a scope is given. An Occurrence: `occurrence` (the default) deletes it and remembers its
 * slot (the refill does not create it again; `restore` of a creation undoes it); `following` ends the Schedule the day
 * before and deletes the open Occurrences from this one, exceptions included; `upcoming`, from a Settled one, does the
 * same from the first Occurrence that is not Settled.
 */
export async function removeOperation(scope: WorkspaceScope, id: string, query: { scope?: unknown; today?: unknown }): Promise<Outcome<Deleted | null>> {
  const asked = parseScope(query.scope);
  if (!asked.ok) return asked;
  const peek = await scope.operations.get(id);
  if (!peek) return fail("operation_not_found", 404);
  if (!peek.scheduleId) {
    if (asked.value !== undefined) return fail("scope_not_applicable", 422);
    return deleteOperation(scope, id);
  }
  const mode = asked.value ?? "occurrence";
  const reach = parseReach(mode, query.today);
  if (!reach.ok) return reach;
  return transact(scope, async (q) => {
    const op = await q.operations.get(id);
    if (!op?.scheduleId || !op.slot) return fail("operation_not_found", 404);
    if (op.transfer) return fail("transfer_side", 409);
    return removeOccurrence(q, { scheduleId: op.scheduleId, slot: op.slot, date: op.date, cleared: op.cleared, remove: async () => void (await q.operations.remove(id)) }, reach.value);
  });
}

/** How far a deletion reaches: the Occurrence alone needs no `today`, the other scopes do (400 `invalid_today`). */
type Reach = { mode: "occurrence" } | { mode: "following" | "upcoming"; today: string };

function parseReach(mode: Scope, rawToday: unknown): Outcome<Reach> {
  if (mode === "occurrence") return { ok: true, value: { mode } };
  const today = parseToday(rawToday);
  return today.ok ? { ok: true, value: { mode, today: today.value } } : today;
}

interface OccurrenceToDelete {
  scheduleId: string;
  slot: string;
  date: string;
  cleared: boolean;
  /** Deletes the Occurrence itself (both operations of a Transfer). */
  remove: () => Promise<void>;
}

/** The scopes of a deletion, for an Occurrence of operations or of Transfers. */
async function removeOccurrence(q: Queries, occurrence: OccurrenceToDelete, reach: Reach): Promise<Outcome<Deleted>> {
  if (reach.mode === "occurrence") {
    await occurrence.remove();
    await q.schedules.skip(occurrence.scheduleId, occurrence.slot);
    return { ok: true, value: { deleted: 1, detached: 0, scheduleId: occurrence.scheduleId, scheduleDeleted: false } };
  }
  const { mode, today } = reach;
  const settled = isSettled(occurrence, today);
  if ((mode === "following") === settled) return fail("scope_not_applicable", 422);
  const old = await q.schedules.get(occurrence.scheduleId);
  if (!old) return fail("schedule_not_found", 404);
  const from = mode === "following" ? occurrence.slot : firstOpenSlot(await q.schedules.occurrences(old.id), today);
  if (from === undefined) return fail("no_upcoming_occurrence", 422);
  const out = await endFrom(q, old, from, today);
  return { ok: true, value: { deleted: out.deleted, detached: out.detached, scheduleId: out.scheduleDeleted ? null : old.id, scheduleDeleted: out.scheduleDeleted } };
}

/**
 * `DELETE /transfers/:id`, with or without a scope (`?scope=&today=`), as `removeOperation` for a Transfer (both sides
 * go together). An ordinary transfer answers null, and 422 `scope_not_applicable` when a scope is given.
 */
export async function removeTransfer(scope: WorkspaceScope, id: string, query: { scope?: unknown; today?: unknown }): Promise<Outcome<Deleted | null>> {
  const asked = parseScope(query.scope);
  if (!asked.ok) return asked;
  const peek = await scope.transfers.get(id);
  if (!peek) return fail("transfer_not_found", 404);
  if (!peek.scheduleId) {
    if (asked.value !== undefined) return fail("scope_not_applicable", 422);
    return transact(scope, async (q) => ((await q.transfers.remove(id)) ? { ok: true, value: null } : fail("transfer_not_found", 404)));
  }
  const mode = asked.value ?? "occurrence";
  const reach = parseReach(mode, query.today);
  if (!reach.ok) return reach;
  return transact(scope, async (q) => {
    const t = await q.transfers.get(id);
    if (!t?.scheduleId || !t.slot) return fail("transfer_not_found", 404);
    return removeOccurrence(q, { scheduleId: t.scheduleId, slot: t.slot, date: t.date, cleared: t.cleared, remove: async () => void (await q.transfers.remove(id)) }, reach.value);
  });
}

/**
 * `DELETE /schedules/:id?today=`: the open Occurrences go, exceptions included; the Settled ones stay, detached
 * (ordinary operations).
 */
export function removeSchedule(scope: WorkspaceScope, id: string, todayRaw: unknown): Promise<Outcome<Deleted>> {
  const today = parseToday(todayRaw);
  if (!today.ok) return Promise.resolve(today);
  return transact(scope, async (q) => {
    const old = await q.schedules.get(id);
    if (!old) return fail("schedule_not_found", 404);
    const out = await endFrom(q, old, "0001-01-01", today.value);
    return { ok: true, value: { deleted: out.deleted, detached: out.detached, scheduleId: null, scheduleDeleted: true } };
  });
}

/**
 * `POST /schedules/:id/stop?today=` ("Stop" of the Recurrences page): the Schedule ends the day before its first open
 * Occurrence and the open ones go, exceptions included; the Settled ones stay as they are. A Schedule with no Settled
 * Occurrence has nothing to keep: it goes altogether (`scheduleDeleted`). 422 `no_upcoming_occurrence` when it is already ended.
 */
export function stopSchedule(scope: WorkspaceScope, id: string, todayRaw: unknown): Promise<Outcome<Deleted>> {
  const today = parseToday(todayRaw);
  if (!today.ok) return Promise.resolve(today);
  return transact(scope, async (q) => {
    const old = await q.schedules.get(id);
    if (!old) return fail("schedule_not_found", 404);
    const from = firstOpenSlot(await q.schedules.occurrences(id), today.value);
    if (from === undefined) return fail("no_upcoming_occurrence", 422);
    const out = await endFrom(q, old, from, today.value);
    return { ok: true, value: { deleted: out.deleted, detached: out.detached, scheduleId: out.scheduleDeleted ? null : id, scheduleDeleted: out.scheduleDeleted } };
  });
}

/** The `restore` object of a creation: the Schedule, the skipped slot and whether the Occurrence comes back as an exception. */
function parseRestore(raw: unknown): Outcome<{ scheduleId: string; slot: string; exception: boolean | undefined }> {
  const object = parseObject(raw, "invalid_restore");
  if (!object.ok) return object;
  const { scheduleId, slot, exception } = object.value;
  if (typeof scheduleId !== "string" || scheduleId === "") return fail("schedule_not_found", 404);
  if (!isValidDay(slot)) return fail("invalid_slot", 400);
  if (exception !== undefined && typeof exception !== "boolean") return fail("invalid_restore", 400);
  return { ok: true, value: { scheduleId, slot, exception } };
}

/**
 * Undoes the deletion of one Occurrence (`POST /operations` with `restore: {scheduleId, slot, exception?}`): the
 * operation is created again with the fields of the request, attached to its Schedule at that slot, and the slot is no
 * longer skipped. 404 `schedule_not_found`, 409 `slot_not_skipped` when that slot was not deleted.
 */
export function restoreOccurrence(scope: WorkspaceScope, input: EditBody): Promise<Outcome<OperationView>> {
  const { restore, ...fields } = input;
  const target = parseRestore(restore);
  if (!target.ok) return Promise.resolve(target);
  const { scheduleId, slot, exception } = target.value;
  const parsed = parseOperationFields(fields);
  if (!parsed.ok) return Promise.resolve(parsed);
  return transact(scope, async (q) => {
    if (!(await q.schedules.get(scheduleId))) return fail("schedule_not_found", 404);
    if (!(await q.schedules.unskip(scheduleId, slot))) return fail("slot_not_skipped", 409);
    const made = await insertChecked(q, parsed.value);
    if (!made.ok) return made;
    await q.schedules.attach(made.value.id, { scheduleId, slot, exception: exception ?? false });
    const row = await q.operations.get(made.value.id);
    return row ? { ok: true, value: row } : fail("operation_not_found", 404);
  });
}


/** As `restoreOccurrence` for a Transfer (`POST /transfers` with `restore`): both operations come back, attached at that slot. */
export function restoreTransferOccurrence(scope: WorkspaceScope, input: EditBody): Promise<Outcome<TransferView>> {
  const { restore, ...fields } = input;
  const target = parseRestore(restore);
  if (!target.ok) return Promise.resolve(target);
  const { scheduleId, slot, exception } = target.value;
  const parsed = parseTransferFields(fields);
  if (!parsed.ok) return Promise.resolve(parsed);
  const { sourceAccountId, targetAccountId, amount, date, description, cleared, estimated } = parsed.value;
  if (sourceAccountId === undefined || targetAccountId === undefined || amount === undefined || date === undefined) return Promise.resolve(fail("invalid_amount", 400));
  return transact(scope, async (q) => {
    const sched = await q.schedules.get(scheduleId);
    if (!sched || sched.targetAccountId === null) return fail("schedule_not_found", 404);
    if (!(await q.schedules.unskip(scheduleId, slot))) return fail("slot_not_skipped", 409);
    const full: TransferInput = { sourceAccountId, targetAccountId, amount, date, description: description ?? null, cleared: cleared ?? false, estimated: cleared ? false : (estimated ?? false) };
    const made = await q.transfers.insert(full);
    if (!made) return fail("account_not_found", 404);
    await q.schedules.attach(made.sourceOperationId, { scheduleId, slot, exception: exception ?? false });
    const row = await q.transfers.get(made.id);
    return row ? { ok: true, value: row } : fail("transfer_not_found", 404);
  });
}
