import type { AccountQueries } from "./scoped";

/** Most accounts a request may name (the plan limit of a workspace is far below). */
export const ACCOUNT_IDS_MAX = 100;
const ID_MAX = 64;

/**
 * The `accountId` parameters of a query (repeated for several accounts), without duplicates in the order given.
 * `undefined`: none was given; `"invalid"`: an empty value, a too long one, or too many.
 */
export function parseAccountIds(params: URLSearchParams): string[] | "invalid" | undefined {
  const all = params.getAll("accountId");
  if (all.length === 0) return undefined;
  if (all.some((id) => id === "" || id.length > ID_MAX)) return "invalid";
  const ids = [...new Set(all)];
  return ids.length > ACCOUNT_IDS_MAX ? "invalid" : ids;
}

/** Whether every id is an account of the workspace (anything else is as unknown as a missing one: the caller answers 404). */
export async function ownsAccounts(accounts: Pick<AccountQueries, "get">, ids: readonly string[]): Promise<boolean> {
  return (await Promise.all(ids.map((id) => accounts.get(id)))).every((a) => a !== undefined);
}
