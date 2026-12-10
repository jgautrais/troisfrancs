import type { AccountQueries, OperationQueries } from "./scoped";

/**
 * Balances, sums and running balances are plain JavaScript integers: they must never leave the safe range.
 * Whatever the order or the dates, no partial sum of a workspace exceeds the total of the absolute values of its
 * opening balances and amounts, so keeping that total (`growth` is how much the write adds to it: the absolute amount of a new row, or the change of absolute value of an edited one) within 2^53 - 1 is enough.
 * Called under the workspace lock, so no concurrent write slips in between the check and the write.
 */
export async function staysInRange(accounts: AccountQueries, operations: OperationQueries, growth: number): Promise<boolean> {
  return BigInt(growth) <= (await headroom(accounts, operations));
}

/** How much the total of absolute values can still grow before leaving the safe range (what `staysInRange` compares `growth` to). */
export async function headroom(accounts: AccountQueries, operations: OperationQueries): Promise<bigint> {
  const openings = (await accounts.list()).reduce((sum, a) => sum + BigInt(Math.abs(a.openingBalance)), 0n);
  return BigInt(Number.MAX_SAFE_INTEGER) - (await operations.absoluteTotal()) - openings;
}
