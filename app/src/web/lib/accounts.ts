export interface Account {
  id: string;
  name: string;
  color: string;
  currency: string;
  /** Integer in minor units. */
  openingBalance: number;
}

const collator = new Intl.Collator("en", { sensitivity: "base" });

/** The list order: alphabetical, case and accents ignored. */
export function sortAccounts(accounts: Account[]): Account[] {
  return [...accounts].sort((a, b) => collator.compare(a.name, b.name));
}

/**
 * Balance of an account, in minor units: opening balance plus operations. Operations do not exist yet,
 * so it is the opening balance; this is the one place to extend once they do.
 */
export function accountBalance(account: Account): number {
  return account.openingBalance;
}

export interface CurrencyTotal {
  currency: string;
  /** Minor units. */
  total: number;
}

/** One total per currency present, by currency code order, never converted or summed across currencies. */
export function totalsByCurrency(accounts: Account[]): CurrencyTotal[] {
  const totals = new Map<string, number>();
  for (const a of accounts) totals.set(a.currency, (totals.get(a.currency) ?? 0) + accountBalance(a));
  return [...totals]
    .map(([currency, total]) => ({ currency, total }))
    .sort((a, b) => (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0));
}
