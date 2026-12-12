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
export function sortAccounts<T extends Account>(accounts: T[]): T[] {
  return [...accounts].sort((a, b) => collator.compare(a.name, b.name));
}

/** An account as the list answers: the server computes every balance, in minor units. */
export interface AccountWithBalances extends Account {
  /** Transfers with this account as source or target: they become plain operations when it is deleted. */
  transferCount: number;
  /** Upcoming occurrences of recurring transfers: they are deleted with the account. */
  upcomingTransferCount?: number;
  /** Opening balance plus the operations up to today. */
  balance: number;
  /** Opening balance plus the cleared operations, whatever their date. */
  clearedBalance: number;
  /** Balance at the `until` date asked for; null without it. */
  projectedBalance: number | null;
  /** An estimated operation is among those of the projected balance; null without `until`. */
  projectedEstimated?: boolean | null;
  /** Income minus expenses over the period asked for (`from` to `until`), transfers excluded; null without it. */
  periodNet?: number | null;
}

/** Total of one currency, computed by the server: currencies are never summed together. */
export interface CurrencyTotal {
  currency: string;
  balance: number;
  projectedBalance?: number;
  /** Only with `until`: an estimated operation contributes to the projected balance. */
  projectedEstimated?: boolean;
  /** Only with `from` and `until`: income minus expenses over that period. */
  periodNet?: number;
}
