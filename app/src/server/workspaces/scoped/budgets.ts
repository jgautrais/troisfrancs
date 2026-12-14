import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { budget, budgetRevision } from "../../db/schema";
import { generateId } from "../../ids";
import { type Handle, isUniqueViolation } from "./shared";

/** What a revision holds, from its month on. */
export interface BudgetRevisionFields {
  /** Integer in minor units of the Budget currency, above 0. */
  amount: number;
  active: boolean;
  /** "Include in projected balance". */
  projected: boolean;
  /** The carrying account when projected, otherwise null (also null for a projected revision whose account was deleted). */
  accountId: string | null;
}

export interface BudgetRevisionView extends BudgetRevisionFields {
  /** "YYYY-MM": the month of effect. */
  month: string;
}

/** A Budget with its history, revisions in month order. */
export interface BudgetView {
  id: string;
  /** Exactly one of `categoryId` and `subcategoryId` is set. */
  categoryId: string | null;
  subcategoryId: string | null;
  currency: string;
  period: "month" | "year";
  /** "YYYY-MM": the Budget does not exist before it. */
  startMonth: string;
  revisions: BudgetRevisionView[];
}

export interface BudgetInput {
  categoryId: string | null;
  subcategoryId: string | null;
  currency: string;
  period: "month" | "year";
  startMonth: string;
  /** The first revision, at `startMonth`. */
  first: BudgetRevisionFields;
}

/** Queries on the Budgets of one workspace. Callers check the category, subcategory and account first (under the workspace lock). */
export interface BudgetQueries {
  /** Every Budget with its revisions: two queries whatever the count. Start month, then id. */
  list(): Promise<BudgetView[]>;
  get(id: string): Promise<BudgetView | undefined>;
  /** `"exists"` when the category (or subcategory) already has a Budget in this currency. */
  insert(input: BudgetInput): Promise<BudgetView | "exists">;
  /** Creates the revision of `month`, or corrects it when there is one. Undefined when the Budget is not in this workspace. */
  upsertRevision(budgetId: string, month: string, fields: BudgetRevisionFields): Promise<BudgetView | undefined>;
  /** Erases the Budget and its history. */
  remove(id: string): Promise<boolean>;
  /**
   * The carrying account goes: every Budget projected on it stops being projected from `fromMonth` on (a revision of
   * that month, the earlier ones untouched). Returns how many Budgets were changed.
   */
  detachAccount(accountId: string, fromMonth: string): Promise<number>;
}

const revisionColumns = {
  budgetId: budgetRevision.budgetId,
  month: budgetRevision.month,
  amount: budgetRevision.amount,
  active: budgetRevision.active,
  projected: budgetRevision.projected,
  accountId: budgetRevision.accountId,
};

const budgetColumns = {
  id: budget.id,
  categoryId: budget.categoryId,
  subcategoryId: budget.subcategoryId,
  currency: budget.currency,
  period: budget.period,
  startMonth: budget.startMonth,
};

type Row = { id: string; categoryId: string | null; subcategoryId: string | null; currency: string; period: string; startMonth: string };
type RevisionRow = BudgetRevisionView & { budgetId: string };

const toView = (row: Row, revisions: RevisionRow[]): BudgetView => ({
  ...row,
  period: row.period as "month" | "year",
  revisions: revisions.map(({ budgetId: _, ...r }) => r),
});

export function budgetQueries(db: Handle, workspaceId: string): BudgetQueries {
  const mine = (id?: string) => (id === undefined ? eq(budget.workspaceId, workspaceId) : and(eq(budget.workspaceId, workspaceId), eq(budget.id, id)));
  const withRevisions = async (rows: Row[]): Promise<BudgetView[]> => {
    if (rows.length === 0) return [];
    const revisions = await db
      .select(revisionColumns)
      .from(budgetRevision)
      .where(inArray(budgetRevision.budgetId, rows.map((r) => r.id)))
      .orderBy(asc(budgetRevision.month));
    return rows.map((r) => toView(r, revisions.filter((v) => v.budgetId === r.id)));
  };
  const load = async (id: string) => (await withRevisions(await db.select(budgetColumns).from(budget).where(mine(id))))[0];
  const stamp = { updatedAt: sql`clock_timestamp()` };
  return {
    list: async () => withRevisions(await db.select(budgetColumns).from(budget).where(mine()).orderBy(asc(budget.startMonth), asc(budget.id))),
    get: load,
    insert: async (input) => {
      const id = generateId();
      try {
        await db.transaction(async (tx) => {
          await tx.insert(budget).values({
            id,
            workspaceId,
            categoryId: input.categoryId,
            subcategoryId: input.subcategoryId,
            currency: input.currency,
            period: input.period,
            startMonth: input.startMonth,
          });
          await tx.insert(budgetRevision).values({ budgetId: id, month: input.startMonth, ...input.first });
        });
      } catch (error) {
        if (isUniqueViolation(error)) return "exists";
        throw error;
      }
      return (await load(id))!;
    },
    upsertRevision: async (budgetId, month, fields) => {
      if (!(await db.select({ id: budget.id }).from(budget).where(mine(budgetId)))[0]) return undefined;
      await db
        .insert(budgetRevision)
        .values({ budgetId, month, ...fields })
        .onConflictDoUpdate({ target: [budgetRevision.budgetId, budgetRevision.month], set: { ...fields, ...stamp } });
      await db.update(budget).set(stamp).where(mine(budgetId));
      return load(budgetId);
    },
    remove: async (id) => (await db.delete(budget).where(mine(id)).returning({ id: budget.id })).length > 0,
    detachAccount: async (accountId, fromMonth) => {
      // The workspace's Budgets projected on this account: in force before the month, or revised from it on.
      const touched = await db
        .select({ id: budget.id })
        .from(budget)
        .innerJoin(budgetRevision, eq(budgetRevision.budgetId, budget.id))
        .where(and(mine(), eq(budgetRevision.accountId, accountId)))
        .groupBy(budget.id);
      let changed = 0;
      for (const { id } of touched) {
        const [atMonth] = await db.select({ month: budgetRevision.month }).from(budgetRevision).where(and(eq(budgetRevision.budgetId, id), eq(budgetRevision.month, fromMonth)));
        const [before] = await db
          .select(revisionColumns)
          .from(budgetRevision)
          .where(and(eq(budgetRevision.budgetId, id), lt(budgetRevision.month, fromMonth)))
          .orderBy(desc(budgetRevision.month))
          .limit(1);
        let touchedNow = false;
        if (!atMonth && before?.accountId === accountId) {
          await db.insert(budgetRevision).values({ budgetId: id, month: fromMonth, amount: before.amount, active: before.active, projected: false, accountId: null });
          touchedNow = true;
        }
        const later = await db
          .update(budgetRevision)
          .set({ projected: false, accountId: null, ...stamp })
          .where(and(eq(budgetRevision.budgetId, id), eq(budgetRevision.accountId, accountId), gte(budgetRevision.month, fromMonth)))
          .returning({ month: budgetRevision.month });
        if (touchedNow || later.length > 0) changed++;
      }
      return changed;
    },
  };
}
