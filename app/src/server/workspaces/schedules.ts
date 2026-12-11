import type { Database } from "../db";
import { isValidDay } from "../../shared/day";
import { endAfterOccurrences, FREQUENCIES, horizonOf, INTERVAL_MAX, OCCURRENCES_MAX, slotsUntil, type Frequency } from "../../shared/recurrence";
import { headroom, staysInRange } from "./balance-range";
import { checkPayee, parseFlags, parseOperationFields, settleFiling, type Filing, type OperationFields } from "./operations";
import { createScope, workspacesWithSchedules, type AccountQueries, type OperationQueries, type OperationView, type ScheduleInput, type ScheduleQueries, type ScheduleView, type WorkspaceScope } from "./scoped";
import { parseObject, type Failure, type Outcome } from "./service";

/** Most Occurrences a Schedule may hold up to the horizon (a daily rule started years ago would create thousands). */
export const SLOTS_MAX = 5000;

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

/** Today in UTC, "YYYY-MM-DD". Only its year matters here (the horizon), so the time zone is not worth a setting. */
export const utcToday = () => new Date().toISOString().slice(0, 10);

/** What the Schedule's rule asks for, before the end is settled. */
export interface RuleFields {
  frequency?: unknown;
  interval?: unknown;
  /** Last day, included. At most one of `endDate` and `occurrences`. */
  endDate?: unknown;
  /** "After N occurrences": stored as the date of the Nth. */
  occurrences?: unknown;
  /** Default of the Occurrences. */
  estimated?: unknown;
}

export interface Rule {
  frequency: Frequency;
  interval: number;
  endDate: string | null;
  estimated: boolean;
}

/** Validates the rule fields; `start` is the first slot, needed to turn "N occurrences" into an end date. */
export function parseRule(input: RuleFields, start: string): Outcome<Rule> {
  const { frequency, interval = 1, endDate, occurrences, estimated = false } = input;
  if (typeof frequency !== "string" || !(FREQUENCIES as readonly string[]).includes(frequency)) return fail("invalid_frequency", 400);
  if (typeof interval !== "number" || !Number.isInteger(interval) || interval < 1 || interval > INTERVAL_MAX) return fail("invalid_interval", 400);
  if (typeof estimated !== "boolean") return fail("invalid_estimated", 400);
  const rule = { start, frequency: frequency as Frequency, interval };
  if (endDate !== undefined && endDate !== null && occurrences !== undefined && occurrences !== null) return fail("invalid_end", 400);
  let end: string | null = null;
  if (endDate !== undefined && endDate !== null) {
    if (!isValidDay(endDate) || endDate < start) return fail("invalid_end_date", 400);
    end = endDate;
  } else if (occurrences !== undefined && occurrences !== null) {
    if (typeof occurrences !== "number" || !Number.isInteger(occurrences) || occurrences < 1 || occurrences > OCCURRENCES_MAX) return fail("invalid_occurrences", 400);
    end = endAfterOccurrences(rule, occurrences);
    if (!isValidDay(end)) return fail("invalid_occurrences", 400);
  }
  return { ok: true, value: { frequency: rule.frequency, interval, endDate: end, estimated } };
}

export const slotsOf = (s: Pick<ScheduleView, "startDate" | "frequency" | "interval" | "endDate"> & { anchorDay?: number }, today: string) =>
  slotsUntil({ start: s.startDate, frequency: s.frequency, interval: s.interval, end: s.endDate, anchorDay: s.anchorDay }, horizonOf(today));

/**
 * Refills every Schedule of one workspace up to the horizon, under its lock, and answers how many Occurrences it created.
 * Idempotent: the slots that exist are left alone, so running it again creates nothing. A Schedule whose missing
 * Occurrences would push the balances out of the safe range (see `balance-range.ts`) is skipped with a warning.
 */
export function refillWorkspace(scope: WorkspaceScope, today: string): Promise<number> {
  return scope.locked(async (accounts, operations, _c, _s, _p, _t, schedules) => {
    let created = 0;
    let room: bigint | undefined;
    for (const s of await schedules.list()) {
      const slots = await schedules.missingSlots(s.id, slotsOf(s, today));
      if (slots.length === 0) continue;
      // The total of the workspace (a scan of all its operations) is read once, and only when something is missing.
      room ??= await headroom(accounts, operations);
      const growth = BigInt(Math.abs(s.amount)) * BigInt(slots.length) * (s.targetAccountId ? 2n : 1n);
      if (growth > room) {
        console.warn(`Schedule ${s.id} not refilled: its Occurrences would leave the safe balance range`);
        continue;
      }
      const made = await schedules.materialize(s.id, slots);
      room -= BigInt(Math.abs(s.amount)) * BigInt(made) * (s.targetAccountId ? 2n : 1n);
      created += made;
    }
    return created;
  });
}

/** Refills every workspace that has a Schedule: server start and the daily timer. Reading never calls it. */
export async function refillAll(database: Database, today: string): Promise<number> {
  let created = 0;
  for (const workspaceId of await workspacesWithSchedules(database)) created += await refillWorkspace(createScope(database, workspaceId), today);
  return created;
}

export interface RefillTimerOptions {
  refill: (today: string) => Promise<unknown>;
  /** "YYYY-MM-DD", read at each run. */
  today: () => string;
  /** Default: one day. */
  everyMs?: number;
  /** Injected in the tests. */
  timers?: { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
}

/**
 * Refills now (`run`) and then every day. The timer is never started by `createApp`: the server entry point starts it
 * and calls `stop` when the process is told to end. A failed run is logged and tried again at the next tick.
 */
export function startRefillTimer({ refill, today, everyMs = 86_400_000, timers }: RefillTimerOptions) {
  const t = timers ?? { set: (fn: () => void, ms: number) => setInterval(fn, ms), clear: (h: unknown) => clearInterval(h as ReturnType<typeof setInterval>) };
  let running: Promise<void> | null = null;
  const run = () => {
    if (running) return running;
    running = refill(today())
      .then((n) => void (typeof n === "number" && n > 0 && console.log(`Schedules refilled: ${n} occurrences created`)))
      .catch((e) => console.error("Schedule refill failed:", e))
      .finally(() => {
        running = null;
      });
    return running;
  };
  const handle = t.set(run, everyMs);
  (handle as { unref?: () => void } | undefined)?.unref?.();
  return { run, stop: () => t.clear(handle) };
}

type Locked = { accounts: AccountQueries; operations: OperationQueries; schedules: ScheduleQueries };

/** Creates the Schedule and its Occurrences up to the horizon, in the caller's transaction. */
export async function insertSchedule(
  { accounts, operations, schedules }: Locked,
  content: Pick<ScheduleInput, "accountId" | "amount" | "description" | "payeeId" | "categoryId" | "subcategoryId" | "targetAccountId">,
  startDate: string,
  rule: Rule,
  today: string,
  adopt?: string,
): Promise<Outcome<{ schedule: ScheduleView; occurrenceCount: number }>> {
  const input: ScheduleInput = { ...content, startDate, ...rule };
  const slots = slotsOf(input as ScheduleView, today);
  if (slots.length === 0) return fail("start_beyond_horizon", 422);
  if (slots.length > SLOTS_MAX) return fail("too_many_occurrences", 422);
  // The adopted operation is already counted in the balances.
  // A Transfer adds its absolute amount to the total twice (both sides).
  const growth = Math.abs(content.amount) * (slots.length - (adopt ? 1 : 0)) * (content.targetAccountId ? 2 : 1);
  if (!(await staysInRange(accounts, operations, growth))) return fail("balance_out_of_range", 409);
  const row = await schedules.insert(input);
  if (!row) return fail("account_not_found", 404);
  if (adopt && !(await schedules.adopt(row.id, adopt))) return fail("operation_not_found", 404);
  await schedules.materialize(row.id, slots);
  return { ok: true, value: { schedule: row, occurrenceCount: slots.length } };
}

type ScheduleBody = OperationFields & RuleFields & { startDate?: unknown };

/**
 * Creates a Schedule of operations and its Occurrences up to the horizon (the first one is on `startDate`).
 * Fields as for an operation (`accountId`, `amount`, `description`, `payeeId`, `categoryId`, `subcategoryId`), plus
 * `startDate`, `frequency`, `interval`, `endDate` or `occurrences`, `estimated`.
 */
export function createSchedule(scope: WorkspaceScope, input: ScheduleBody, today = utcToday()): Promise<Outcome<{ schedule: ScheduleView; occurrenceCount: number }>> {
  const parsed = prepare(input);
  if (!parsed.ok) return Promise.resolve(parsed);
  const { fields, startDate, rule } = parsed.value;
  return scope.locked(async (accounts, operations, categories, subcategories, payees, _t, schedules) => {
    const filed = await checkScheduleContent(accounts, categories, subcategories, payees, fields);
    if (!filed.ok) return filed;
    return insertSchedule({ accounts, operations, schedules }, filed.value, startDate, rule, today);
  });
}

/** The operation fields a Schedule takes, as validated (not yet checked against the workspace). */
export interface Content {
  accountId: string;
  amount: number;
  description?: string | null;
  payeeId?: string | null;
  categoryId?: string | null;
  subcategoryId?: string | null;
}

function prepare(input: ScheduleBody): Outcome<{ fields: Content; startDate: string; rule: Rule }> {
  const { startDate, frequency, interval, endDate, occurrences, estimated, ...rest } = input;
  const parsed = parseOperationFields({ ...rest, date: startDate });
  if (!parsed.ok) return parsed;
  const { accountId, amount, date, description, payeeId, categoryId, subcategoryId } = parsed.value;
  if (accountId === undefined || amount === undefined || date === undefined) {
    const missing = amount === undefined ? "invalid_amount" : date === undefined ? "invalid_date" : null;
    return missing ? fail(missing, 400) : fail("account_not_found", 404);
  }
  const rule = parseRule({ frequency, interval, endDate, occurrences, estimated }, date);
  if (!rule.ok) return rule;
  return { ok: true, value: { fields: { accountId, amount, description, payeeId, categoryId, subcategoryId }, startDate: date, rule: rule.value } };
}

/** The content checks of an operation: account, payee, label, filing (all under the workspace lock). */
export async function checkScheduleContent(
  accounts: AccountQueries,
  categories: Parameters<typeof settleFiling>[0],
  subcategories: Parameters<typeof settleFiling>[1],
  payees: Parameters<typeof checkPayee>[0],
  f: Content,
): Promise<Outcome<Pick<ScheduleInput, "accountId" | "amount" | "description" | "payeeId" | "categoryId" | "subcategoryId">>> {
  if (!(await accounts.get(f.accountId))) return fail("account_not_found", 404);
  const gone = await checkPayee(payees, f.payeeId);
  if (gone) return { ok: false, ...gone };
  if (!f.description && !f.payeeId) return fail("description_or_payee_required", 422);
  const filing = await settleFiling(categories, subcategories, { categoryId: f.categoryId, subcategoryId: f.subcategoryId }, { categoryId: null, subcategoryId: null });
  if (!filing.ok) return filing;
  const { categoryId, subcategoryId }: Filing = filing.value ?? { categoryId: null, subcategoryId: null };
  return { ok: true, value: { accountId: f.accountId, amount: f.amount, description: f.description ?? null, payeeId: f.payeeId ?? null, categoryId, subcategoryId } };
}

/**
 * Creates an operation that repeats (`POST /operations` with a `repeat` object): same fields as an ordinary operation, the
 * `repeat` fields are those of a Schedule without the content. The operation is the first Occurrence and is what comes back.
 */
export function createRepeatedOperation(scope: WorkspaceScope, input: OperationFields & { repeat?: unknown }, today = utcToday()): Promise<Outcome<OperationView>> {
  const { repeat, cleared, estimated: own, ...fields } = input;
  const rule = parseObject(repeat, "invalid_repeat");
  if (!rule.ok) return Promise.resolve(rule);
  const flags = parseFlags({ cleared, estimated: own });
  if (!flags.ok) return Promise.resolve(flags);
  const { frequency, interval, endDate, occurrences, estimated } = rule.value as RuleFields;
  // The Schedule's default comes from `repeat`, else from the operation; the operation's own flag is its own.
  const parsed = prepare({ ...fields, frequency, interval, endDate, occurrences, estimated: estimated ?? flags.value.estimated, startDate: fields.date });
  if (!parsed.ok) return Promise.resolve(parsed);
  const { fields: content, startDate, rule: ruleOf } = parsed.value;
  return scope.locked(async (accounts, operations, categories, subcategories, payees, _t, schedules) => {
    const filed = await checkScheduleContent(accounts, categories, subcategories, payees, content);
    if (!filed.ok) return filed;
    const made = await insertSchedule({ accounts, operations, schedules }, filed.value, startDate, ruleOf, today);
    if (!made.ok) return made;
    const first = await operations.getOccurrence(made.value.schedule.id, startDate);
    if (!first) return fail("operation_not_found", 404);
    // Clearing confirms the amount; otherwise the operation keeps the flag it was given.
    const changes = flags.value.cleared ? { cleared: true, estimated: false } : flags.value.estimated !== undefined && flags.value.estimated !== first.estimated ? { estimated: flags.value.estimated } : undefined;
    return { ok: true, value: changes ? ((await operations.update(first.id, changes)) ?? first) : first };
  });
}

/**
 * Makes an existing operation the first Occurrence of a new Schedule (its date is the start; the operation is kept, not
 * duplicated) and creates the following ones up to the horizon. `Estimated`, frequency, interval and end come from `input`.
 * One side of a transfer makes the whole transfer the first Occurrence of a Schedule of Transfers. 409 `already_recurring` for an Occurrence.
 */
export function repeatOperation(scope: WorkspaceScope, operationId: string, input: RuleFields, today = utcToday()): Promise<Outcome<{ schedule: ScheduleView; occurrenceCount: number }>> {
  return scope.locked(async (accounts, operations, _c, _s, _p, transfers, schedules) => {
    const current = await operations.get(operationId);
    if (!current) return fail("operation_not_found", 404);
    if (current.scheduleId) return fail("already_recurring", 409);
    const rule = parseRule(input, current.date);
    if (!rule.ok) return rule;
    if (current.transfer) {
      // One side of a Transfer: the whole Transfer becomes the first Occurrence of a Schedule of Transfers.
      const whole = await transfers.get(current.transfer.id);
      if (!whole) return fail("operation_not_found", 404);
      return insertSchedule({ accounts, operations, schedules }, { accountId: whole.sourceAccountId, targetAccountId: whole.targetAccountId, amount: whole.amount, description: whole.description, payeeId: null, categoryId: null, subcategoryId: null }, whole.date, rule.value, today, whole.sourceOperationId);
    }
    const { accountId, amount, description, payeeId, categoryId, subcategoryId } = current;
    return insertSchedule({ accounts, operations, schedules }, { accountId, amount, description, payeeId, categoryId, subcategoryId }, current.date, rule.value, today, operationId);
  });
}

/** The Schedules of the workspace, oldest start first. */
export const listSchedules = (scope: WorkspaceScope) => scope.schedules.list();

export async function getSchedule(scope: WorkspaceScope, id: string): Promise<Outcome<ScheduleView>> {
  const row = await scope.schedules.get(id);
  return row ? { ok: true, value: row } : fail("schedule_not_found", 404);
}
