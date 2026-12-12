import { isValidMinor } from "../../shared/money";
import { isValidDay as isDay } from "../../shared/day";
import type { Account } from "./accounts";
import { DESCRIPTION_MAX } from "./operation-form";

/** What the transfer form of the operation dialog edits. `amount` is absolute (above 0), null while the field is empty. */
export interface TransferFields {
  date: string;
  description: string;
  /** The account the money leaves, "" until chosen. */
  sourceId: string;
  /** The account the money reaches, "" until chosen. */
  targetId: string;
  amount: number | null;
  cleared: boolean;
  estimated: boolean;
}

/** A transfer as the dialog opens it (and as the API stores it): the common fields once, the amount absolute. */
export interface TransferValues {
  id: string;
  sourceAccountId: string;
  targetAccountId: string;
  amount: number;
  date: string;
  description: string | null;
  cleared: boolean;
  /** Absent from an answer that predates the flag. */
  estimated?: boolean;
  /** The Schedule this transfer is an Occurrence of, its slot, and whether it follows the Schedule no more; absent for an ordinary transfer. */
  scheduleId?: string | null;
  slot?: string | null;
  exception?: boolean;
  /** Id of an operation of the transfer (the row it was opened from): what the scope calls read. */
  operationId?: string;
}

/** The body of the API for a creation. */
export interface TransferBody {
  sourceAccountId: string;
  targetAccountId: string;
  amount: number;
  date: string;
  description: string | null;
  cleared: boolean;
  /** Sent only when set. */
  estimated?: boolean;
}

export type TransferField = "amount" | "description" | "date" | "source" | "target";
export interface TransferError {
  field: TransferField;
  key: string;
}

export const newTransferFields = (today: string, sourceId: string): TransferFields => ({ date: today, description: "", sourceId, targetId: "", amount: null, cleared: false, estimated: false });

export const transferFields = (t: TransferValues): TransferFields => ({
  date: t.date,
  description: t.description ?? "",
  sourceId: t.sourceAccountId,
  targetId: t.targetAccountId,
  amount: t.amount,
  cleared: t.cleared,
  estimated: t.estimated === true,
});

/**
 * The accounts a transfer from `sourceId` can go to: the same currency, never the source itself. While no source is
 * chosen (or it is unknown) nothing narrows the list.
 */
export function targetAccounts<T extends Account>(accounts: readonly T[], sourceId: string): T[] {
  const source = accounts.find((a) => a.id === sourceId);
  return source ? accounts.filter((a) => a.id !== source.id && a.currency === source.currency) : [...accounts];
}

/** The target to keep once the source changed: the same one when it is still offered, else "" (cleared). */
export const reconcileTarget = (accounts: readonly Account[], sourceId: string, targetId: string): string =>
  targetAccounts(accounts, sourceId).some((a) => a.id === targetId) ? targetId : "";

/** Errors in the order of the dialog's fields (amount, description, date, source, target): the checks of the API. */
export function validateTransferForm(fields: TransferFields, accounts: readonly Account[]): TransferError[] {
  const errors: TransferError[] = [];
  if (fields.amount === null || fields.amount <= 0 || !isValidMinor(fields.amount)) errors.push({ field: "amount", key: "transfer_error_amount" });
  if (fields.description.trim().length > DESCRIPTION_MAX) errors.push({ field: "description", key: "operation_error_description_long" });
  if (!isDay(fields.date)) errors.push({ field: "date", key: "operation_error_date" });
  const source = accounts.find((a) => a.id === fields.sourceId);
  const target = accounts.find((a) => a.id === fields.targetId);
  if (!source) errors.push({ field: "source", key: "operation_error_account" });
  if (!target) errors.push({ field: "target", key: "transfer_error_target" });
  else if (target.id === fields.sourceId) errors.push({ field: "target", key: "transfer_error_same" });
  else if (source && source.currency !== target.currency) errors.push({ field: "target", key: "transfer_error_currency" });
  return errors;
}

/** The body of a creation for a valid form; a blank description goes as null. */
export const transferPayload = (fields: TransferFields): TransferBody => ({
  ...(fields.estimated ? { estimated: true } : {}),
  sourceAccountId: fields.sourceId,
  targetAccountId: fields.targetId,
  amount: fields.amount as number,
  date: fields.date,
  description: fields.description.trim() || null,
  cleared: fields.cleared,
});

/** The body of an edit: only the fields that differ from the stored transfer (the API refuses an empty change). */
export function transferChanges(fields: TransferFields, stored: TransferValues): Partial<TransferBody> {
  const next = transferPayload(fields);
  const changes: Partial<TransferBody> = {};
  if (next.sourceAccountId !== stored.sourceAccountId) changes.sourceAccountId = next.sourceAccountId;
  if (next.targetAccountId !== stored.targetAccountId) changes.targetAccountId = next.targetAccountId;
  if (next.amount !== stored.amount) changes.amount = next.amount;
  if (next.date !== stored.date) changes.date = next.date;
  if (next.description !== (stored.description?.trim() || null)) changes.description = next.description;
  if (next.cleared !== stored.cleared) changes.cleared = next.cleared;
  if (fields.estimated !== (stored.estimated === true)) changes.estimated = fields.estimated;
  return changes;
}

/** The transfer behind one of its two sides in a list: the negative side is the source. */
export function transferFromRow(row: {
  id?: string;
  scheduleId?: string | null;
  slot?: string | null;
  exception?: boolean;
  accountId: string;
  amount: number;
  date: string;
  description: string | null;
  cleared: boolean;
  estimated?: boolean;
  transfer: { id: string; counterpartAccountId: string };
}): TransferValues {
  const outgoing = row.amount < 0;
  return {
    id: row.transfer.id,
    sourceAccountId: outgoing ? row.accountId : row.transfer.counterpartAccountId,
    targetAccountId: outgoing ? row.transfer.counterpartAccountId : row.accountId,
    amount: Math.abs(row.amount),
    date: row.date,
    description: row.description,
    cleared: row.cleared,
    estimated: row.estimated === true,
    ...(row.scheduleId ? { scheduleId: row.scheduleId, slot: row.slot ?? null, exception: row.exception === true } : {}),
    ...(row.id ? { operationId: row.id } : {}),
  };
}

/** The field and the message of an error code of the server (or "network"). */
export function transferErrorKey(code: string): { field: TransferField | null; key: string } {
  switch (code) {
    case "currency_mismatch":
      return { field: "target", key: "transfer_error_currency" };
    case "same_account":
      return { field: "target", key: "transfer_error_same" };
    case "invalid_source":
      return { field: "source", key: "operation_error_account" };
    case "invalid_target":
      return { field: "target", key: "transfer_error_target" };
    case "invalid_amount":
      return { field: "amount", key: "transfer_error_amount" };
    case "balance_out_of_range":
      return { field: "amount", key: "operation_error_balance_range" };
    case "invalid_description":
      return { field: "description", key: "operation_error_description_long" };
    case "invalid_date":
      return { field: "date", key: "operation_error_date" };
    case "account_not_found":
      return { field: null, key: "operation_error_account_gone" };
    case "transfer_not_found":
      return { field: null, key: "transfer_error_gone" };
    default:
      return { field: null, key: "error_generic" };
  }
}

/** What the undo of the deletion of one occurrence of a recurring transfer puts back: its values, and the slot it held in its rule; none for a transfer outside a rule. */
export function transferUndo(t: TransferValues) {
  if (!t.scheduleId || !t.slot) return undefined;
  return { body: transferPayload(transferFields(t)), restore: { scheduleId: t.scheduleId, slot: t.slot, exception: t.exception === true } };
}
