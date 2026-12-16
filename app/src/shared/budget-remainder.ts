import { horizonOf } from "./recurrence";

/** What a Budget revision holds, from its month on (mirrors the server's `BudgetRevisionView`). */
export interface TrackRevision {
  /** "YYYY-MM": the month of effect. */
  month: string;
  amount: number;
  active: boolean;
  projected: boolean;
  /** Null once the carrying account is deleted: such a revision no longer counts as projected. */
  accountId: string | null;
}

/** A Budget as the calculation reads it. */
export interface TrackBudget {
  id: string;
  /** Exactly one of `categoryId` and `subcategoryId` is set. */
  categoryId: string | null;
  subcategoryId: string | null;
  /** The category of a subcategory Budget (what nests it under a category Budget), null for a category Budget. */
  parentCategoryId: string | null;
  currency: string;
  period: "month" | "year";
  /** "YYYY-MM". */
  startMonth: string;
  /** In month order. */
  revisions: readonly TrackRevision[];
}

/** One month of a Budget that has a line (active, from its start month on). */
export interface TrackMonth {
  /** "YYYY-MM". */
  month: string;
  /** The amount in force (for a yearly Budget: the limit of the whole year, a step curve over the revisions). */
  amount: number;
  /** Net outflow of the category (or subcategory) in the month, minor units; negative when refunds exceed the spending. */
  consumed: number;
  /** Null for a month that is over, or beyond the horizon. */
  remainder: number | null;
  /** Yearly Budgets only: the consumed amount of the year up to this month, and the limit in force. */
  cumulative?: { consumed: number; envelope: number };
  /** What the period is measured against: the amount in force (the limit of the whole year for a yearly Budget). */
  limit: number;
  /** What is used against `limit` at this month: the month's `consumed` (a yearly Budget: the year's cumulative up to the month). */
  used: number;
  /** `used` is above `limit`; refunds (a negative `used`) are never over. */
  over: boolean;
  /** `used - limit` when over, else 0. */
  overBy: number;
  /** 0 to 100, the fill of the bar: a negative or empty `used` fills nothing. */
  percent: number;
  /** Consumed over the whole period: the month's own, or for a yearly Budget the whole calendar year (the same on every month). */
  periodConsumed: number;
  /** What is left over the whole period, for the months that still have a remainder: the month's own, or for a yearly Budget the sum of its open months (the same on every month). Null when no month is open. */
  periodRemainder: number | null;
  /** A monthly category Budget: what the projected Budgets of its subcategories keep out of its remainder this month. Empty otherwise. */
  reserved: { budgetId: string; amount: number }[];
}

const monthKey = (year: number, index: number) => `${String(year).padStart(4, "0")}-${String(index + 1).padStart(2, "0")}`;

/** The revision in force in `month`: the latest one at or before it. */
export function revisionAt<T extends { month: string }>(revisions: readonly T[], month: string): T | undefined {
  let found: T | undefined;
  for (const r of revisions) if (r.month <= month) found = r;
  return found;
}

/** `total` over `count` parts, the extra minor units on the first part: the parts add up to `total`. */
export function spread(total: number, count: number): number[] {
  if (count <= 0) return [];
  const share = Math.floor(total / count);
  const parts = Array<number>(count).fill(share);
  parts[0] += total - share * count;
  return parts;
}

/** Whether a revision counts as projected: projected and still carried by an account. */
export const isProjected = (r: TrackRevision): boolean => r.projected && r.accountId !== null;

interface Line {
  revision: TrackRevision;
  /** The month still has a remainder: the current month, or a later one up to the horizon. */
  open: boolean;
}

/**
 * Consumed, amount in force and remainder of every Budget, month by month, for one calendar `year`. Pure: the consumed
 * amounts come from SQL sums. `consumed` maps a Budget id to its 12 monthly net outflows (January first).
 * `today` is "YYYY-MM-DD", the browser's.
 *
 * Rules:
 * - monthly: `min(amount, max(0, amount - consumed - remainders of nested Budgets))`: refunds never lift it above the amount;
 * - yearly: `min(limit, max(0, limit - consumed over the year - remainders of nested Budgets))`, spread evenly over the open months
 *   (the first open month, the current one in the current year, takes the extra minor units). The limit is the amount in
 *   force in the first open month; consumption counts the whole calendar year.
 * - a future revision counts now: its gap to the amount before it is spread over the open months it covers (the extra
 *   minor units on the first of them), a decrease never takes a month below 0; several revisions apply in cascade;
 * - only the current month and later ones up to the horizon of the Schedules have a remainder; a month where the Budget is
 *   inactive, or before its start month, has no line at all;
 * - a category Budget deducts the remainders of the active, projected Budgets of its subcategories (same currency).
 */
export function trackBudgets(budgets: readonly TrackBudget[], consumed: ReadonlyMap<string, readonly number[]>, year: number, today: string): Map<string, TrackMonth[]> {
  const todayMonth = today.slice(0, 7);
  const horizonMonth = horizonOf(today).slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => monthKey(year, i));
  const spent = (b: TrackBudget) => consumed.get(b.id) ?? Array<number>(12).fill(0);

  const linesOf = (b: TrackBudget): (Line | undefined)[] =>
    months.map((m) => {
      if (m < b.startMonth) return undefined;
      const revision = revisionAt(b.revisions, m);
      return revision?.active ? { revision, open: m >= todayMonth && m <= horizonMonth } : undefined;
    });

  /** Remainder per month (null where there is none), `deduction` already taken out. */
  const remainders = (b: TrackBudget, lines: (Line | undefined)[], deduction: readonly number[]): (number | null)[] => {
    const used = spent(b);
    const out = Array<number | null>(12).fill(null);
    if (b.period === "month") {
      lines.forEach((l, i) => {
        if (l?.open) out[i] = Math.min(l.revision.amount, Math.max(0, l.revision.amount - used[i] - deduction[i]));
      });
      return out;
    }
    const open = lines.flatMap((l, i) => (l?.open ? [i] : []));
    if (open.length === 0) return out;
    const limit = lines[open[0]]!.revision.amount;
    const yearTotal = used.reduce((a, v) => a + v, 0);
    const taken = open.reduce((a, i) => a + deduction[i], 0);
    const parts = spread(Math.min(limit, Math.max(0, limit - yearTotal - taken)), open.length);
    // A future revision counts now: its gap to the amount before it is spread over the open months it covers, in cascade.
    let before = limit;
    for (const [k, i] of open.entries()) {
      const r = lines[i]!.revision;
      if (k === 0 || r === lines[open[k - 1]]!.revision) continue;
      const gap = r.amount - before;
      before = r.amount;
      const tail = open.slice(k);
      spread(gap, tail.length).forEach((part, t) => (parts[k + t] = Math.max(0, parts[k + t] + part)));
    }
    open.forEach((i, k) => (out[i] = parts[k]));
    return out;
  };

  const none = Array<number>(12).fill(0);
  const result = new Map<string, TrackMonth[]>();
  const lineCache = new Map<string, (Line | undefined)[]>();
  const lines = (b: TrackBudget) => lineCache.get(b.id) ?? lineCache.set(b.id, linesOf(b)).get(b.id)!;

  // Subcategory Budgets first: they take nothing out of anything, and their remainders are deducted from the category's.
  const remainderOf = new Map<string, (number | null)[]>();
  const reservedOf = new Map<string, { budgetId: string; amount: number }[][]>();
  for (const b of budgets) if (b.subcategoryId !== null) remainderOf.set(b.id, remainders(b, lines(b), none));
  for (const b of budgets) {
    if (b.subcategoryId !== null) continue;
    const deduction = Array<number>(12).fill(0);
    const reserved = Array.from({ length: 12 }, () => [] as { budgetId: string; amount: number }[]);
    reservedOf.set(b.id, reserved);
    for (const s of budgets) {
      if (s.subcategoryId === null || s.parentCategoryId !== b.categoryId || s.currency !== b.currency) continue;
      const rems = remainderOf.get(s.id)!;
      lines(s).forEach((l, i) => {
        if (!l || !isProjected(l.revision) || rems[i] === null) return;
        deduction[i] += rems[i]!;
        if (rems[i]! > 0) reserved[i].push({ budgetId: s.id, amount: rems[i]! });
      });
    }
    remainderOf.set(b.id, remainders(b, lines(b), deduction));
  }

  for (const b of budgets) {
    const used = spent(b);
    const rems = remainderOf.get(b.id)!;
    const yearly = b.period === "year";
    const yearConsumed = used.reduce((a, v) => a + v, 0);
    const open = rems.filter((r): r is number => r !== null);
    const yearRemainder = open.length ? open.reduce((a, v) => a + v, 0) : null;
    let running = 0;
    const out: TrackMonth[] = [];
    lines(b).forEach((l, i) => {
      running += used[i];
      if (!l) return;
      const limit = l.revision.amount;
      const spentNow = yearly ? running : used[i];
      const over = spentNow > limit;
      const row: TrackMonth = {
        month: months[i], amount: limit, consumed: used[i], remainder: rems[i],
        limit, used: spentNow, over, overBy: over ? spentNow - limit : 0,
        percent: spentNow <= 0 || limit <= 0 ? 0 : Math.min(100, Math.round((spentNow / limit) * 100)),
        periodConsumed: yearly ? yearConsumed : used[i],
        periodRemainder: yearly ? yearRemainder : rems[i],
        reserved: yearly ? [] : (reservedOf.get(b.id)?.[i] ?? []),
      };
      if (yearly) row.cumulative = { consumed: running, envelope: limit };
      out.push(row);
    });
    result.set(b.id, out);
  }
  return result;
}
