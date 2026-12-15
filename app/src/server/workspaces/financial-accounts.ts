import { staysInRange } from "./balance-range";
import { isCurrencyCode } from "../../shared/currency";
import { isValidMinor } from "../../shared/money";
import { isSwatch, type Swatch } from "../swatches";
import type { AccountInput, AccountView, WorkspaceScope } from "./scoped";
import { cleanName, pickDefaultSwatch, type Failure, type Outcome } from "./service";
import { isValidDay as isDateText } from "../../shared/day";
import { projectedRemainders } from "./budget-tracking";

export const ACCOUNTS_MAX = 50;
export const DEFAULT_CURRENCY = "EUR";

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

const isCurrency = isCurrencyCode;

const collator = new Intl.Collator("en", { sensitivity: "base" });
const byName = (a: AccountView, b: AccountView) => collator.compare(a.name, b.name) || a.name.localeCompare(b.name);

type Input = { name?: unknown; color?: unknown; currency?: unknown; openingBalance?: unknown };

export async function listAccounts(scope: WorkspaceScope): Promise<AccountView[]> {
  return (await scope.accounts.list()).sort(byName);
}

export interface AccountWithBalances extends AccountView {
  /** Transfers with this account as source or target that become plain operations on the other account when it is deleted. */
  transferCount: number;
  /** Upcoming Occurrences of recurring transfers (dated `today` or later, not cleared): they are deleted with the account. */
  upcomingTransferCount: number;
  /** Opening balance plus the operations dated up to and including `today`. */
  balance: number;
  /** Opening balance plus the cleared operations, whatever their date. */
  clearedBalance: number;
  /** Opening balance plus the operations dated up to and including `until`; null without `until`. */
  projectedBalance: number | null;
  /** True when an estimated operation, or the remainder of a Projected Budget, is among the terms of the projected balance (null without `until`). */
  projectedEstimated: boolean | null;
  /** Income minus expenses dated from `from` to `until` (transfers excluded unless the Preference `transfersInNet` is on); null unless both are given. */
  periodNet: number | null;
}

export interface CurrencyTotals {
  currency: string;
  balance: number;
  /** Only with `until`. */
  projectedBalance?: number;
  /** Only with `until`: an estimated operation contributes to the projected balance. */
  projectedEstimated?: boolean;
  /** Only with `from` and `until`: income minus expenses over that period. */
  periodNet?: number;
}

const safe = (n: number): number => {
  if (!Number.isSafeInteger(n)) throw new RangeError(`Balance out of the safe integer range: ${n}`);
  return n;
};

/**
 * The accounts with their balances, and the totals per currency (never summed across currencies, sorted by code).
 * `today` and `until` come from the browser: `today` is required, `until` (optional) must not precede it.
 */
export async function listAccountsWithBalances(
  scope: WorkspaceScope,
  query: { today?: unknown; until?: unknown; from?: unknown },
  /** The Preference `transfersInNet` of the user who reads: the two sides of a Transfer then count in the net of their account. */
  options: { transfersInNet?: boolean } = {},
): Promise<Outcome<{ accounts: AccountWithBalances[]; totals: CurrencyTotals[] }>> {
  if (!isDateText(query.today)) return fail("invalid_today", 400);
  const today = query.today;
  if (query.until !== undefined && (!isDateText(query.until) || query.until < today)) return fail("invalid_until", 400);
  const until = query.until as string | undefined;
  // The period of the net (income minus expenses) is `from` to `until`: `from` needs `until` and must not follow it.
  if (query.from !== undefined && (!isDateText(query.from) || until === undefined || query.from > until)) return fail("invalid_from", 400);
  const from = query.from as string | undefined;
  const withNet = from !== undefined;
  // The Budget remainders weigh on the projected balance of their carrying account, from the last day of their month on.
  const [accounts, sums, transfers, remainders] = await Promise.all([
    listAccounts(scope),
    scope.operations.sums({ today, until, from, transfersInNet: options.transfersInNet }),
    scope.transfers.countByAccount(today),
    until === undefined ? [] : projectedRemainders(scope, { today, to: until }),
  ]);
  const withBalances = accounts.map((a): AccountWithBalances => {
    const s = sums.get(a.id);
    const mine = remainders.filter((r) => r.accountId === a.id);
    return {
      ...a,
      transferCount: transfers.get(a.id)?.plain ?? 0,
      upcomingTransferCount: transfers.get(a.id)?.upcoming ?? 0,
      balance: safe(a.openingBalance + (s?.upToToday ?? 0)),
      clearedBalance: safe(a.openingBalance + (s?.cleared ?? 0)),
      projectedBalance: until === undefined ? null : safe(a.openingBalance + (s?.upToUntil ?? 0) - mine.reduce((sum, r) => sum + r.amount, 0)),
      projectedEstimated: until === undefined ? null : ((s?.estimatedUpToUntil ?? false) || mine.length > 0),
      periodNet: withNet ? (s?.periodNet ?? 0) : null,
    };
  });
  const byCurrency = new Map<string, CurrencyTotals>();
  for (const a of withBalances) {
    const t = byCurrency.get(a.currency) ?? { currency: a.currency, balance: 0, ...(until === undefined ? {} : { projectedBalance: 0, projectedEstimated: false }), ...(withNet ? { periodNet: 0 } : {}) };
    t.balance = safe(t.balance + a.balance);
    if (t.projectedBalance !== undefined) {
      t.projectedBalance = safe(t.projectedBalance + (a.projectedBalance ?? 0));
      t.projectedEstimated = t.projectedEstimated || a.projectedEstimated === true;
    }
    if (t.periodNet !== undefined) t.periodNet = safe(t.periodNet + (a.periodNet ?? 0));
    byCurrency.set(a.currency, t);
  }
  const totals = [...byCurrency.values()].sort((x, y) => (x.currency < y.currency ? -1 : x.currency > y.currency ? 1 : 0));
  return { ok: true, value: { accounts: withBalances, totals } };
}

export function createAccount(scope: WorkspaceScope, input: Input): Promise<Outcome<AccountView>> {
  const name = cleanName(input.name);
  if (!name) return Promise.resolve(fail("invalid_name", 400));
  if (input.color !== undefined && !isSwatch(input.color)) return Promise.resolve(fail("invalid_color", 400));
  if (input.currency !== undefined && !isCurrency(input.currency)) return Promise.resolve(fail("invalid_currency", 400));
  if (!isValidMinor(input.openingBalance)) return Promise.resolve(fail("invalid_opening_balance", 400));
  const openingBalance = input.openingBalance;
  return scope.locked(async ({ accounts }): Promise<Outcome<AccountView>> => {
    const existing = await accounts.list();
    if (existing.length >= ACCOUNTS_MAX) return fail("limit_reached", 409);
    if (existing.some((a) => a.name.toLowerCase() === name.toLowerCase())) return fail("name_taken", 409);
    const color = (input.color as Swatch | undefined) ?? pickDefaultSwatch(existing.map((a) => a.color));
    const currency = (input.currency as string | undefined) ?? (await accounts.lastCurrency()) ?? DEFAULT_CURRENCY;
    const row = await accounts.insert({ name, color, currency, openingBalance });
    return row === "name_taken" ? fail("name_taken", 409) : { ok: true, value: row };
  });
}

/** Changes the given fields of an account (the currency included: same integer, no conversion). */
export function updateAccount(scope: WorkspaceScope, id: string, input: Input): Promise<Outcome<AccountView>> {
  const changes: Partial<AccountInput> = {};
  if (input.name !== undefined) {
    const name = cleanName(input.name);
    if (!name) return Promise.resolve(fail("invalid_name", 400));
    changes.name = name;
  }
  if (input.color !== undefined) {
    if (!isSwatch(input.color)) return Promise.resolve(fail("invalid_color", 400));
    changes.color = input.color;
  }
  if (input.currency !== undefined) {
    if (!isCurrency(input.currency)) return Promise.resolve(fail("invalid_currency", 400));
    changes.currency = input.currency;
  }
  if (input.openingBalance !== undefined) {
    if (!isValidMinor(input.openingBalance)) return Promise.resolve(fail("invalid_opening_balance", 400));
    changes.openingBalance = input.openingBalance;
  }
  if (Object.keys(changes).length === 0) return Promise.resolve(fail("nothing_to_change", 400));
  return scope.locked(async ({ accounts, operations }): Promise<Outcome<AccountView>> => {
    const current = await accounts.get(id);
    if (!current) return fail("account_not_found", 404);
    // The workspace lock keeps a concurrent operation creation from slipping in between the check and the write.
    if (changes.currency !== undefined && changes.currency !== current.currency && (await operations.countOfAccount(id)) > 0) {
      return fail("currency_locked", 409);
    }
    if (changes.name) {
      const clash = (await accounts.list()).some((a) => a.id !== id && a.name.toLowerCase() === changes.name!.toLowerCase());
      if (clash) return fail("name_taken", 409);
    }
    if (
      changes.openingBalance !== undefined &&
      !(await staysInRange(accounts, operations, Math.abs(changes.openingBalance) - Math.abs(current.openingBalance)))
    ) {
      return fail("balance_out_of_range", 409);
    }
    const row = await accounts.update(id, changes);
    if (row === undefined) return fail("account_not_found", 404);
    return row === "name_taken" ? fail("name_taken", 409) : { ok: true, value: row };
  });
}

/**
 * Deletes an account for good, once the typed name matches. The last account of a workspace can go too. The other side
 * of each of its transfers becomes a plain operation ("Virement vers/depuis <name>"), in the same transaction.
 */
export function deleteAccount(scope: WorkspaceScope, id: string, typedName: unknown, todayRaw?: unknown): Promise<Outcome<null>> {
  return scope.locked(async ({ accounts, transfers, schedules, budgets }): Promise<Outcome<null>> => {
    const current = await accounts.get(id);
    if (!current) return fail("account_not_found", 404);
    if (typeof typedName !== "string" || typedName.trim().toLowerCase() !== current.name.toLowerCase()) return fail("name_mismatch", 400);
    // The Schedules of Transfers that end at this account go with it (the database cascades them): their open Occurrences
    // first, both sides, so that no future Transfer is left on the other account. The Settled ones stay as ordinary transfers.
    // The browser's today (the dialog counted with it): without it "open" has no meaning, so it is required then.
    const touched = (await schedules.list()).filter((s) => s.targetAccountId !== null && (s.accountId === id || s.targetAccountId === id));
    if (touched.length > 0) {
      if (!isDateText(todayRaw)) return fail("invalid_today", 400);
      for (const s of touched) await schedules.removeOpen(s.id, { fromSlot: "0001-01-01", today: todayRaw, exceptions: true });
    }
    // A Budget projected on this account stops being projected from the current month (its history stays): the browser's today again.
    if (isDateText(todayRaw)) await budgets.detachAccount(id, todayRaw.slice(0, 7));
    else if ((await budgets.list()).some((b) => b.revisions.some((r) => r.accountId === id))) return fail("invalid_today", 400);
    await transfers.detachAccount(id, current.name);
    await accounts.remove(id);
    return { ok: true, value: null };
  });
}

