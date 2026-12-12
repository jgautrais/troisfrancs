import { and, count, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { financialAccount, operation, transfer } from "../../db/schema";
import { generateId } from "../../ids";
import type { Handle } from "./shared";

/** A transfer as the API shows it: the common fields once, and the ids of its two sides. `amount` is absolute. */
export interface TransferView {
  id: string;
  sourceAccountId: string;
  targetAccountId: string;
  amount: number;
  date: string;
  description: string | null;
  cleared: boolean;
  estimated: boolean;
  sourceOperationId: string;
  targetOperationId: string;
  /** The Schedule this transfer is an Occurrence of, its slot and whether it is an exception; null / false for an ordinary transfer. */
  scheduleId: string | null;
  slot: string | null;
  exception: boolean;
}

export interface TransferInput {
  sourceAccountId: string;
  targetAccountId: string;
  /** Absolute value, above 0. */
  amount: number;
  date: string;
  description: string | null;
  cleared: boolean;
  /** Absent means false. */
  estimated?: boolean;
}

/**
 * Queries on the transfers of one workspace: the only code that writes the operations of a transfer, both sides
 * together in one transaction. An account of another workspace is as unknown as a missing one (`undefined`).
 * Call them under `scope.locked` (the checks of the service rely on the workspace lock).
 */
export interface TransferQueries {
  get(id: string): Promise<TransferView | undefined>;
  insert(input: TransferInput): Promise<TransferView | undefined>;
  /** Rewrites both sides (accounts included) from `input`. */
  update(id: string, input: TransferInput): Promise<TransferView | undefined>;
  /** Deletes both sides and the transfer row. */
  remove(id: string): Promise<boolean>;
  /**
   * Transfers of each account (accounts without any are absent from the map): `upcoming` are open Occurrences of a recurrence
   * (dated `today` or later, not cleared), which the deletion of the account deletes; `plain` are all the others, which become
   * ordinary operations on the other account.
   */
  countByAccount(today: string): Promise<Map<string, { plain: number; upcoming: number }>>;
  /**
   * Before the deletion of an account: the other side of each of its transfers becomes an ordinary operation described
   * "Virement vers <name>" (it was the source) or "Virement depuis <name>" (it was the target), and the transfers go.
   * Returns how many transfers were concerned.
   */
  detachAccount(accountId: string, accountName: string): Promise<number>;
}

export function transferQueries(db: Handle, workspaceId: string): TransferQueries {
  const mine = (id: string) => and(eq(transfer.workspaceId, workspaceId), eq(transfer.id, id));
  const sides = { id: operation.id, accountId: operation.accountId, amount: operation.amount, date: operation.date, description: operation.description, cleared: operation.cleared, estimated: operation.estimated, scheduleId: operation.scheduleId, slot: operation.slot, exception: operation.exception };
  const get = async (id: string): Promise<TransferView | undefined> => {
    const rows = await db
      .select(sides)
      .from(operation)
      .where(and(eq(operation.workspaceId, workspaceId), eq(operation.transferId, id)));
    const source = rows.find((r) => r.amount < 0);
    const target = rows.find((r) => r.amount > 0);
    if (!source || !target) return undefined;
    return {
      id,
      sourceAccountId: source.accountId,
      targetAccountId: target.accountId,
      amount: target.amount,
      date: target.date,
      description: target.description,
      cleared: target.cleared,
      estimated: target.estimated,
      sourceOperationId: source.id,
      targetOperationId: target.id,
      scheduleId: source.scheduleId,
      slot: source.slot,
      exception: source.exception,
    };
  };
  const ownsAccounts = async (ids: string[]) =>
    (await db.select({ id: financialAccount.id }).from(financialAccount).where(and(eq(financialAccount.workspaceId, workspaceId), inArray(financialAccount.id, ids)))).length === new Set(ids).size;
  const common = (input: TransferInput) => ({ date: input.date, description: input.description, cleared: input.cleared, estimated: input.estimated ?? false });
  return {
    get,
    insert: async (input) => {
      if (!(await ownsAccounts([input.sourceAccountId, input.targetAccountId]))) return undefined;
      const id = generateId();
      return db.transaction(async (tx) => {
        await tx.insert(transfer).values({ id, workspaceId });
        // clock_timestamp(): microseconds, so the two sides never share a creation time.
        const side = (accountId: string, amount: number) =>
          tx.insert(operation).values({ id: generateId(), workspaceId, accountId, amount, transferId: id, ...common(input), createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` });
        await side(input.sourceAccountId, -input.amount);
        await side(input.targetAccountId, input.amount);
        return get(id);
      });
    },
    update: async (id, input) => {
      if (!(await ownsAccounts([input.sourceAccountId, input.targetAccountId]))) return undefined;
      return db.transaction(async (tx) => {
        const current = await transferQueries(tx, workspaceId).get(id);
        if (!current) return undefined;
        const write = (operationId: string, accountId: string, amount: number) =>
          tx.update(operation).set({ accountId, amount, ...common(input), updatedAt: new Date() }).where(and(eq(operation.workspaceId, workspaceId), eq(operation.id, operationId)));
        await write(current.sourceOperationId, input.sourceAccountId, -input.amount);
        await write(current.targetOperationId, input.targetAccountId, input.amount);
        return transferQueries(tx, workspaceId).get(id);
      });
    },
    remove: async (id) =>
      db.transaction(async (tx) => {
        await tx.delete(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.transferId, id)));
        return (await tx.delete(transfer).where(mine(id)).returning({ id: transfer.id })).length > 0;
      }),
    countByAccount: async (today) => {
      const open = sql`${operation.scheduleId} is not null and ${operation.date} >= ${today} and not ${operation.cleared}`;
      const rows = await db
        .select({ accountId: operation.accountId, upcoming: sql<number>`count(*) filter (where ${open})`.mapWith(Number), n: count() })
        .from(operation)
        .where(and(eq(operation.workspaceId, workspaceId), isNotNull(operation.transferId)))
        .groupBy(operation.accountId);
      return new Map(rows.map((r) => [r.accountId, { plain: r.n - r.upcoming, upcoming: r.upcoming }]));
    },
    detachAccount: async (accountId, accountName) =>
      db.transaction(async (tx) => {
        const own = await tx
          .select({ id: operation.transferId })
          .from(operation)
          .where(and(eq(operation.workspaceId, workspaceId), eq(operation.accountId, accountId), isNotNull(operation.transferId)));
        const ids = own.flatMap((r) => (r.id === null ? [] : [r.id]));
        if (ids.length === 0) return 0;
        // The side of the deleted account is the source when the other one is the target: "Virement vers" it.
        await tx
          .update(operation)
          .set({
            description: sql`case when ${operation.amount} < 0 then ${`Virement vers ${accountName}`} else ${`Virement depuis ${accountName}`} end`,
            transferId: null,
            scheduleId: null,
            slot: null,
            exception: false,
            updatedAt: new Date(),
          })
          .where(and(eq(operation.workspaceId, workspaceId), inArray(operation.transferId, ids), ne(operation.accountId, accountId)));
        // The deleted account's own sides go first: unlinked they would have no description (a transfer needs none), which the
        // operation check refuses, whatever the account deletion is about to do with them.
        await tx.delete(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.accountId, accountId), inArray(operation.transferId, ids)));
        await tx.delete(transfer).where(and(eq(transfer.workspaceId, workspaceId), inArray(transfer.id, ids)));
        return ids.length;
      }),
  };
}
