/**
 * Pure logic of the account selector of the operation dialog (DESIGN.md, "Account selector"): the search over the
 * accounts offered. The component only draws it.
 */
import type { Account } from "./accounts";
import { cleanCategoryName } from "./category-manage";
import { fold } from "./category-picker";

export { highlight } from "./category-picker";

/**
 * The accounts matching the query (case and accents ignored), in list order inside each tier: name starting with it,
 * name containing it, then currency code starting with it ("usd"). An empty query gives them all.
 */
export function searchAccounts<T extends Account>(accounts: readonly T[], query: string): T[] {
  const needle = fold(cleanCategoryName(query));
  if (needle === "") return [...accounts];
  const starts: T[] = [];
  const inside: T[] = [];
  const currency: T[] = [];
  for (const account of accounts) {
    const at = fold(account.name).indexOf(needle);
    if (at === 0) starts.push(account);
    else if (at > 0) inside.push(account);
    else if (fold(account.currency).startsWith(needle)) currency.push(account);
  }
  return [...starts, ...inside, ...currency];
}
