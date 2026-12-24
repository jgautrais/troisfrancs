import { and, asc, count, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Database } from "../../db";
import { category, financialAccount, operation, payee, schedule, scheduleSkippedSlot, subcategory, transfer, workspace } from "../../db/schema";
import { generateId } from "../../ids";

/** A Schedule as the API shows it. */
export interface ScheduleView {
  id: string;
  /** The account of each Occurrence; the source account for a Schedule of Transfers. */
  accountId: string;
  /** The account the money reaches when each Occurrence is a Transfer (`amount` is then absolute), null for operations. */
  targetAccountId: string | null;
  /** Signed integer in minor units, what each Occurrence receives (absolute, above 0, for a Schedule of Transfers). */
  amount: number;
  /** Null when the Schedule has a payee and no description. */
  description: string | null;
  payeeId: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
  /** Default of the Occurrences. */
  estimated: boolean;
  /** "YYYY-MM-DD": first slot. */
  startDate: string;
  /** Day of the month the slots aim at: that of `startDate`, unless a split started the Schedule on a slot that fell short of it. */
  anchorDay: number;
  frequency: "day" | "week" | "month" | "year";
  interval: number;
  /** Last day a slot may fall on, included; null: no end. */
  endDate: string | null;
}

/** `anchorDay` is the day of `startDate` when absent. */
export type ScheduleInput = Omit<ScheduleView, "id" | "anchorDay" | "targetAccountId"> & { anchorDay?: number; targetAccountId?: string | null };

/** What the edit and delete scopes need to know of an Occurrence. */
export interface OccurrenceRow {
  id: string;
  date: string;
  slot: string;
  cleared: boolean;
  exception: boolean;
}

/** What the Recurrences page shows of a Schedule's Occurrences at a given day. `nextDate`: the earliest open one (null when none). */
export interface OccurrenceTally {
  scheduleId: string;
  nextDate: string | null;
  upcoming: number;
  exceptions: number;
  settled: number;
}

/** The fields an Occurrence takes from its Schedule. */
export type OccurrenceContent = Pick<ScheduleView, "accountId" | "amount" | "description" | "payeeId" | "categoryId" | "subcategoryId"> & { targetAccountId?: string | null };

export interface ScheduleQueries {
  list(): Promise<ScheduleView[]>;
  get(id: string): Promise<ScheduleView | undefined>;
  /** Undefined when the account, payee, category or subcategory is not one of this workspace. */
  insert(input: ScheduleInput): Promise<ScheduleView | undefined>;
  /** The given slots of the Schedule that have no Occurrence yet (a moved Occurrence still holds its slot). One index range, no write. */
  missingSlots(scheduleId: string, slots: readonly string[]): Promise<string[]>;
  /**
   * Creates the Occurrences of the given slots that do not exist yet ("YYYY-MM-DD" dates, the Schedule's own).
   * A slot already taken, whether its Occurrence moved or not, is left alone: the unique (Schedule, slot) makes this
   * idempotent and safe when two processes run it together. Answers how many rows it created.
   */
  materialize(scheduleId: string, slots: readonly string[]): Promise<number>;
  /** Makes an operation of the workspace (both sides of a transfer, for a Schedule of Transfers) the Occurrence of `slot` (its own date) of the Schedule; false when it is none of them. */
  adopt(scheduleId: string, operationId: string): Promise<boolean>;
  /** Changes the Schedule (workspace references are the caller's to check). Undefined when it does not exist. */
  update(id: string, changes: Partial<ScheduleInput>): Promise<ScheduleView | undefined>;
  /** Deletes the Schedule (its skipped slots go with it). The caller detaches or deletes its Occurrences first. */
  remove(id: string): Promise<boolean>;
  /** Every Occurrence still attached to the Schedule. */
  occurrences(scheduleId: string): Promise<OccurrenceRow[]>;
  /** Points every Occurrence (both sides of a Transfer) dated `date` or earlier: Cleared, and no longer estimated (pointing and estimated never go together). Answers how many rows. */
  settleThrough(scheduleId: string, date: string): Promise<number>;
  /** One grouped read for every Schedule of the workspace that still has an Occurrence: open (neither dated before `today` nor Cleared), exceptions among them, and Settled ones. */
  tallyOccurrences(today: string): Promise<OccurrenceTally[]>;
  /** Deletes the open Occurrences (neither dated before `today` nor Cleared) whose slot is `fromSlot` or later; the exceptions only with `exceptions`. Answers how many. */
  removeOpen(scheduleId: string, query: { fromSlot: string; today: string; exceptions: boolean }): Promise<number>;
  /** Detaches the open exceptions from `fromSlot` on: they become ordinary operations. Answers how many. */
  detachOpenExceptions(scheduleId: string, query: { fromSlot: string; today: string }): Promise<number>;
  /** Detaches every Occurrence still attached: they become ordinary operations. */
  detachAll(scheduleId: string): Promise<number>;
  /** Reattaches to `toId` every Occurrence and skipped slot of `fromId` from `fromSlot` on. */
  move(fromId: string, toId: string, fromSlot: string): Promise<void>;
  /** Reattaches to `toId` the skipped slots of `fromId` from `fromSlot` on, and nothing else: a deleted date stays deleted under the new Schedule. */
  moveSkipped(fromId: string, toId: string, fromSlot: string): Promise<void>;
  /** Gives the open Occurrences that are not exceptions, from `fromSlot` on, the content of a Schedule. Answers how many. */
  applyContent(scheduleId: string, query: { fromSlot: string; today: string }, content: OccurrenceContent & { estimated: boolean }): Promise<number>;
  /** Sets how an operation is attached: to a Schedule at a slot (or to none), exception or not. */
  attach(operationId: string, to: { scheduleId: string; slot: string; exception: boolean } | null): Promise<boolean>;
  /** Remembers a slot whose Occurrence was deleted: the refill leaves it alone. */
  skip(scheduleId: string, slot: string): Promise<void>;
  /** Forgets a skipped slot; false when it was not skipped. */
  unskip(scheduleId: string, slot: string): Promise<boolean>;
  /** Forgets the skipped slots from `fromSlot` on: only for the part of a Schedule that is deleted for good. */
  dropSkipped(scheduleId: string, fromSlot: string): Promise<void>;
  /** Schedules whose only identification is this payee (no description): the payee's deletion would leave them empty. */
  countNamedByPayeeOnly(payeeId: string): Promise<number>;
  /** Schedules per payee, ended ones included, in one grouped query. With `payeeId`, only that payee is read. */
  payeeCounts(payeeId?: string): Promise<Map<string, number>>;
  /** Gives every Schedule of one payee to another of this workspace; unlike an edit, it splits nothing and leaves the Occurrences alone. */
  movePayee(fromId: string, toId: string): Promise<void>;
}

const scheduleColumns = {
  id: schedule.id,
  accountId: schedule.accountId,
  targetAccountId: schedule.targetAccountId,
  amount: schedule.amount,
  description: schedule.description,
  payeeId: schedule.payeeId,
  categoryId: schedule.categoryId,
  subcategoryId: schedule.subcategoryId,
  estimated: schedule.estimated,
  startDate: schedule.startDate,
  anchorDay: schedule.anchorDay,
  frequency: schedule.frequency,
  interval: schedule.interval,
  endDate: schedule.endDate,
};

/** Rows per INSERT of the Occurrences: well under the 65,535 parameters of one statement. */
const MATERIALIZE_CHUNK = 500;

export function scheduleQueries(db: Pick<Database["db"], "select" | "insert" | "update" | "delete">, workspaceId: string): ScheduleQueries {
  const mine = (id: string) => and(eq(schedule.workspaceId, workspaceId), eq(schedule.id, id));
  const view = (row: Omit<ScheduleView, "frequency"> & { frequency: string }) => row as ScheduleView;
  const get = async (id: string) => {
    const [row] = await db.select(scheduleColumns).from(schedule).where(mine(id));
    return row && view(row);
  };
  /** An Occurrence counts once: a Transfer has two operations, its source side (negative) stands for it. */
  const oncePerOccurrence = or(isNull(operation.transferId), lt(operation.amount, 0));
  const attached = (scheduleId: string) => and(eq(operation.workspaceId, workspaceId), eq(operation.scheduleId, scheduleId));
  /** Open: not dated before `today`, not Cleared (the opposite of Settled), from a slot on. */
  const openFrom = (fromSlot: string, today: string) => and(gte(operation.slot, fromSlot), gte(operation.date, today), eq(operation.cleared, false));
  const moveSkipped = async (fromId: string, toId: string, fromSlot: string) => {
    await db.update(scheduleSkippedSlot).set({ scheduleId: toId }).where(and(eq(scheduleSkippedSlot.scheduleId, fromId), gte(scheduleSkippedSlot.slot, fromSlot)));
  };
  return {
    list: async () =>
      (await db.select(scheduleColumns).from(schedule).where(eq(schedule.workspaceId, workspaceId)).orderBy(asc(schedule.startDate), asc(schedule.id))).map(view),
    get,
    insert: async (input) => {
      const has = async (rows: Promise<unknown[]>) => (await rows).length > 0;
      if (!(await has(db.select({ id: financialAccount.id }).from(financialAccount).where(and(eq(financialAccount.workspaceId, workspaceId), eq(financialAccount.id, input.accountId)))))) return undefined;
      if (input.targetAccountId != null && !(await has(db.select({ id: financialAccount.id }).from(financialAccount).where(and(eq(financialAccount.workspaceId, workspaceId), eq(financialAccount.id, input.targetAccountId)))))) return undefined;
      if (input.payeeId != null && !(await has(db.select({ id: payee.id }).from(payee).where(and(eq(payee.workspaceId, workspaceId), eq(payee.id, input.payeeId)))))) return undefined;
      if (input.categoryId != null) {
        if (!(await has(db.select({ id: category.id }).from(category).where(and(eq(category.workspaceId, workspaceId), eq(category.id, input.categoryId)))))) return undefined;
        if (input.subcategoryId != null) {
          const owner = await db
            .select({ id: subcategory.id })
            .from(subcategory)
            .where(and(eq(subcategory.workspaceId, workspaceId), eq(subcategory.categoryId, input.categoryId), eq(subcategory.id, input.subcategoryId)));
          if (owner.length === 0) return undefined;
        }
      } else if (input.subcategoryId != null) return undefined;
      const [row] = await db
        .insert(schedule)
        .values({ id: generateId(), workspaceId, ...input, anchorDay: input.anchorDay ?? Number(input.startDate.slice(8, 10)), createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
        .returning({ id: schedule.id });
      return row && (await get(row.id));
    },
    missingSlots: async (scheduleId, slots) => {
      const have = new Set((await db.select({ slot: operation.slot }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.scheduleId, scheduleId)))).map((r) => r.slot));
      // A deleted Occurrence is skipped, not created again.
      for (const r of await db.select({ slot: scheduleSkippedSlot.slot }).from(scheduleSkippedSlot).where(eq(scheduleSkippedSlot.scheduleId, scheduleId))) have.add(r.slot);
      return slots.filter((slot) => !have.has(slot));
    },
    materialize: async (scheduleId, missing) => {
      const rule = await get(scheduleId);
      if (!rule || missing.length === 0) return 0;
      let created = 0;
      if (rule.targetAccountId !== null) {
        // A Transfer per slot: the transfer row, then both sides. The unique (Schedule, slot) counts the source side only.
        const target = rule.targetAccountId;
        for (let i = 0; i < missing.length; i += MATERIALIZE_CHUNK) {
          const slots = missing.slice(i, i + MATERIALIZE_CHUNK);
          const ids = slots.map(() => generateId());
          await db.insert(transfer).values(ids.map((id) => ({ id, workspaceId })));
          const common = (slot: string, transferId: string) => ({
            workspaceId,
            date: slot,
            description: rule.description,
            estimated: rule.estimated,
            transferId,
            scheduleId,
            slot,
          });
          const made = await db
            .insert(operation)
            .values(slots.map((slot, k) => ({ id: generateId(), accountId: rule.accountId, amount: -rule.amount, ...common(slot, ids[k]), createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })))
            .onConflictDoNothing({ target: [operation.scheduleId, operation.slot], where: sql`${operation.scheduleId} is not null and (${operation.transferId} is null or ${operation.amount} < 0)` })
            .returning({ transferId: operation.transferId });
          const kept = new Set(made.map((r) => r.transferId));
          const lost = ids.filter((id) => !kept.has(id));
          if (lost.length > 0) await db.delete(transfer).where(inArray(transfer.id, lost));
          const keptSlots = slots.map((slot, k) => [slot, ids[k]] as const).filter(([, id]) => kept.has(id));
          if (keptSlots.length > 0) {
            await db.insert(operation).values(keptSlots.map(([slot, id]) => ({ id: generateId(), accountId: target, amount: rule.amount, ...common(slot, id), createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })));
          }
          created += made.length;
        }
        return created;
      }
      for (let i = 0; i < missing.length; i += MATERIALIZE_CHUNK) {
        const rows = await db
          .insert(operation)
          .values(
            missing.slice(i, i + MATERIALIZE_CHUNK).map((slot) => ({
              id: generateId(),
              workspaceId,
              accountId: rule.accountId,
              amount: rule.amount,
              date: slot,
              description: rule.description,
              estimated: rule.estimated,
              payeeId: rule.payeeId,
              categoryId: rule.categoryId,
              subcategoryId: rule.subcategoryId,
              scheduleId,
              slot,
              // clock_timestamp(): microseconds, so two operations never share a creation time.
              createdAt: sql`clock_timestamp()`,
              updatedAt: sql`clock_timestamp()`,
            })),
          )
          .onConflictDoNothing({ target: [operation.scheduleId, operation.slot], where: sql`${operation.scheduleId} is not null and (${operation.transferId} is null or ${operation.amount} < 0)` })
          .returning({ id: operation.id });
        created += rows.length;
      }
      return created;
    },
    adopt: async (scheduleId, operationId) => {
      const rule = await get(scheduleId);
      if (!rule) return false;
      const [op] = await db.select({ transferId: operation.transferId }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.id, operationId), isNull(operation.scheduleId)));
      if (!op || (op.transferId !== null) !== (rule.targetAccountId !== null)) return false;
      const rows = await db
        .update(operation)
        .set({ scheduleId, slot: operation.date, updatedAt: new Date() })
        .where(and(eq(operation.workspaceId, workspaceId), op.transferId === null ? eq(operation.id, operationId) : eq(operation.transferId, op.transferId), isNull(operation.scheduleId)))
        .returning({ id: operation.id });
      return rows.length > 0;
    },
    update: async (id, changes) => {
      const { id: _ignored, ...set } = changes as Partial<ScheduleInput> & { id?: string };
      if (Object.keys(set).length > 0) await db.update(schedule).set({ ...set, updatedAt: new Date() }).where(mine(id));
      return get(id);
    },
    remove: async (id) => {
      if (!(await get(id))) return false;
      await db.delete(schedule).where(mine(id));
      return true;
    },
    occurrences: (scheduleId) =>
      db
        .select({ id: operation.id, date: operation.date, slot: sql<string>`${operation.slot}`, cleared: operation.cleared, exception: operation.exception })
        .from(operation)
        .where(and(attached(scheduleId), oncePerOccurrence))
        .orderBy(asc(operation.slot)),
    settleThrough: async (scheduleId, date) =>
      (await db.update(operation).set({ cleared: true, estimated: false, updatedAt: new Date() }).where(and(attached(scheduleId), lte(operation.date, date))).returning({ id: operation.id })).length,
    tallyOccurrences: (today) => {
      const open = sql`(${operation.cleared} = false and ${operation.date} >= ${today})`;
      return db
        .select({
          scheduleId: sql<string>`${operation.scheduleId}`,
          nextDate: sql<string | null>`min(${operation.date}) filter (where ${open})`,
          upcoming: sql<number>`count(*) filter (where ${open})`.mapWith(Number),
          exceptions: sql<number>`count(*) filter (where ${open} and ${operation.exception})`.mapWith(Number),
          settled: sql<number>`count(*) filter (where not ${open})`.mapWith(Number),
        })
        .from(operation)
        .where(and(eq(operation.workspaceId, workspaceId), isNotNull(operation.scheduleId), oncePerOccurrence))
        .groupBy(operation.scheduleId);
    },
    removeOpen: async (scheduleId, { fromSlot, today, exceptions }) => {
      const rows = await db
        .delete(operation)
        .where(and(attached(scheduleId), openFrom(fromSlot, today), exceptions ? undefined : eq(operation.exception, false)))
        .returning({ transferId: operation.transferId, amount: operation.amount });
      // The Transfers of the Occurrences that went: both sides are deleted, the transfer rows go too.
      const transferIds = [...new Set(rows.flatMap((r) => (r.transferId === null ? [] : [r.transferId])))];
      if (transferIds.length > 0) await db.delete(transfer).where(and(eq(transfer.workspaceId, workspaceId), inArray(transfer.id, transferIds)));
      return rows.filter((r) => r.transferId === null || r.amount < 0).length;
    },
    detachOpenExceptions: async (scheduleId, { fromSlot, today }) =>
      (
        await db
          .update(operation)
          .set({ scheduleId: null, slot: null, exception: false, updatedAt: new Date() })
          .where(and(attached(scheduleId), openFrom(fromSlot, today), eq(operation.exception, true)))
          .returning({ transferId: operation.transferId, amount: operation.amount })
      ).filter((r) => r.transferId === null || r.amount < 0).length,
    detachAll: async (scheduleId) =>
      (
        await db
          .update(operation)
          .set({ scheduleId: null, slot: null, exception: false, updatedAt: new Date() })
          .where(attached(scheduleId))
          .returning({ transferId: operation.transferId, amount: operation.amount })
      ).filter((r) => r.transferId === null || r.amount < 0).length,
    move: async (fromId, toId, fromSlot) => {
      await db.update(operation).set({ scheduleId: toId }).where(and(attached(fromId), gte(operation.slot, fromSlot)));
      await moveSkipped(fromId, toId, fromSlot);
    },
    moveSkipped,
    applyContent: async (scheduleId, { fromSlot, today }, content) => {
      const where = and(attached(scheduleId), openFrom(fromSlot, today), eq(operation.exception, false));
      const { targetAccountId, ...rest } = content;
      if (targetAccountId == null) return (await db.update(operation).set({ ...rest, updatedAt: new Date() }).where(where).returning({ id: operation.id })).length;
      // A Transfer: the source side (negative) and the target side (positive) each get their account and sign.
      const common = { description: rest.description, estimated: rest.estimated, updatedAt: new Date() };
      const out = await db.update(operation).set({ ...common, accountId: rest.accountId, amount: -Math.abs(rest.amount) }).where(and(where, lt(operation.amount, 0))).returning({ id: operation.id });
      await db.update(operation).set({ ...common, accountId: targetAccountId, amount: Math.abs(rest.amount) }).where(and(where, gt(operation.amount, 0)));
      return out.length;
    },
    attach: async (operationId, to) => {
      const set = to ? { scheduleId: to.scheduleId, slot: to.slot, exception: to.exception, updatedAt: new Date() } : { scheduleId: null, slot: null, exception: false, updatedAt: new Date() };
      // The sides of a Transfer are attached together.
      const [op] = await db.select({ transferId: operation.transferId }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.id, operationId)));
      if (!op) return false;
      await db.update(operation).set(set).where(and(eq(operation.workspaceId, workspaceId), op.transferId === null ? eq(operation.id, operationId) : eq(operation.transferId, op.transferId)));
      return true;
    },
    skip: async (scheduleId, slot) => {
      if (!(await get(scheduleId))) return;
      await db.insert(scheduleSkippedSlot).values({ scheduleId, slot }).onConflictDoNothing();
    },
    unskip: async (scheduleId, slot) => {
      if (!(await get(scheduleId))) return false;
      return (await db.delete(scheduleSkippedSlot).where(and(eq(scheduleSkippedSlot.scheduleId, scheduleId), eq(scheduleSkippedSlot.slot, slot))).returning({ slot: scheduleSkippedSlot.slot })).length > 0;
    },
    dropSkipped: async (scheduleId, fromSlot) => {
      await db.delete(scheduleSkippedSlot).where(and(eq(scheduleSkippedSlot.scheduleId, scheduleId), gte(scheduleSkippedSlot.slot, fromSlot)));
    },
    payeeCounts: async (payeeId) => {
      const rows = await db
        .select({ payeeId: schedule.payeeId, n: count() })
        .from(schedule)
        .where(and(eq(schedule.workspaceId, workspaceId), payeeId === undefined ? isNotNull(schedule.payeeId) : eq(schedule.payeeId, payeeId)))
        .groupBy(schedule.payeeId);
      return new Map(rows.map((r) => [r.payeeId!, r.n]));
    },
    movePayee: async (fromId, toId) => {
      if ((await db.select({ id: payee.id }).from(payee).where(and(eq(payee.workspaceId, workspaceId), eq(payee.id, toId)))).length === 0) return;
      await db.update(schedule).set({ payeeId: toId, updatedAt: new Date() }).where(and(eq(schedule.workspaceId, workspaceId), eq(schedule.payeeId, fromId)));
    },
    countNamedByPayeeOnly: async (payeeId) =>
      (await db.select({ n: count() }).from(schedule).where(and(eq(schedule.workspaceId, workspaceId), eq(schedule.payeeId, payeeId), isNull(schedule.description))))[0].n,
  };
}

/** The workspaces that have at least one Schedule: what the daily refill walks through (every workspace is refilled under its own lock). */
export async function workspacesWithSchedules(database: Database): Promise<string[]> {
  return (await database.db.selectDistinct({ workspaceId: schedule.workspaceId }).from(schedule)).map((r) => r.workspaceId);
}
