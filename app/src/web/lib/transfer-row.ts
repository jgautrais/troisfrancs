/**
 * How a row of the operations list shows a transfer. The server decides what a row is (one row for a transfer whose two
 * sides are both in the filters, `merged`; else each side alone): the client only draws it, it never pairs rows.
 */

/** The fields of a list row that matter to a transfer. */
export interface TransferRowFields {
  id: string;
  accountId: string;
  accountName: string;
  accountColor: string;
  /** Signed: the source side is negative. A merged row is the source side. */
  amount: number;
  date: string;
  description: string | null;
  cleared: boolean;
  /** The amount is approximate. */
  estimated?: boolean;
  transfer?: { id: string; counterpartAccountId: string } | null;
  /** The Schedule the transfer is an Occurrence of (on both sides), and whether it follows it no more. */
  scheduleId?: string | null;
  exception?: boolean;
  merged?: boolean;
  counterpartAccountName?: string | null;
  counterpartAccountColor?: string | null;
}

export interface AccountMark {
  name: string;
  color: string;
}

export type RowKind =
  | { kind: "operation" }
  /** One line "from → to": the money leaves `from` and reaches `to`. */
  | { kind: "merged"; from: AccountMark; to: AccountMark }
  /** One side alone: "to" when the row is the source side (money goes to `counterpart`), "from" when it is the target side. */
  | { kind: "side"; direction: "to" | "from"; counterpart: AccountMark };

export function rowKind(row: TransferRowFields): RowKind {
  if (!row.transfer) return { kind: "operation" };
  const own = { name: row.accountName, color: row.accountColor };
  const other = { name: row.counterpartAccountName ?? "", color: row.counterpartAccountColor ?? "" };
  const isSource = row.amount < 0;
  if (row.merged) return isSource ? { kind: "merged", from: own, to: other } : { kind: "merged", from: other, to: own };
  return { kind: "side", direction: isSource ? "to" : "from", counterpart: other };
}

/** What is said of a transfer row in a sentence (pointing, announcements): its description, else "Virement"/"Transfer" and the accounts. */
export function transferSentence(row: TransferRowFields, texts: { merged: (p: { from: string; to: string }) => string; to: (p: { account: string }) => string; from: (p: { account: string }) => string }): string {
  const kind = rowKind(row);
  const label = kind.kind === "merged" ? texts.merged({ from: kind.from.name, to: kind.to.name }) : kind.kind === "side" ? texts[kind.direction]({ account: kind.counterpart.name }) : "";
  const description = row.description?.trim();
  return description ? `${label} · ${description}` : label;
}

/** The body that creates the transfer of a row again (the undo of a deletion): source, target, absolute amount and common fields. */
export function transferBodyOfRow(row: TransferRowFields & { transfer: { id: string; counterpartAccountId: string } }) {
  const isSource = row.amount < 0;
  return {
    sourceAccountId: isSource ? row.accountId : row.transfer.counterpartAccountId,
    targetAccountId: isSource ? row.transfer.counterpartAccountId : row.accountId,
    amount: Math.abs(row.amount),
    date: row.date,
    description: row.description,
    cleared: row.cleared,
    ...(row.estimated ? { estimated: true } : {}),
  };
}
