import { isValidMinor } from "../../shared/money";
import type { Account } from "./accounts";

export const DESCRIPTION_MAX = 200;

/** What the operation dialog edits. `negative` is the sign an empty amount starts with; the amount itself is signed. */
export interface OperationFields {
  date: string;
  description: string;
  accountId: string;
  /** Signed minor units, null while the field is empty. */
  amount: number | null;
  negative: boolean;
  cleared: boolean;
}

export interface OperationValues {
  id: string;
  accountId: string;
  amount: number;
  date: string;
  description: string;
  cleared: boolean;
}

/** A new operation: today (the day of the browser), an expense until the sign is flipped, not cleared. */
export const newOperationFields = (today: string, accountId: string): OperationFields => ({
  date: today,
  description: "",
  accountId,
  amount: null,
  negative: true,
  cleared: false,
});

export const operationFields = (o: OperationValues): OperationFields => ({
  date: o.date,
  description: o.description,
  accountId: o.accountId,
  amount: o.amount,
  negative: o.amount < 0,
  cleared: o.cleared,
});

/** The accounts an operation can be moved to: all of them for a new one, those of the same currency when editing. */
export function compatibleAccounts<T extends Account>(accounts: T[], editedAccountId: string | null): T[] {
  const current = editedAccountId === null ? undefined : accounts.find((a) => a.id === editedAccountId);
  return current ? accounts.filter((a) => a.currency === current.currency) : accounts;
}

export type OperationField = "amount" | "description" | "date" | "account";
export interface FieldError {
  field: OperationField;
  key: string;
}

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Errors in the order of the dialog's fields (amount, description, date, account). */
export function validateOperationForm(fields: OperationFields): FieldError[] {
  const errors: FieldError[] = [];
  if (fields.amount === null || fields.amount === 0 || !isValidMinor(fields.amount)) errors.push({ field: "amount", key: "operation_error_amount" });
  const description = fields.description.trim();
  if (description.length === 0) errors.push({ field: "description", key: "operation_error_description_empty" });
  else if (description.length > DESCRIPTION_MAX) errors.push({ field: "description", key: "operation_error_description_long" });
  if (!isDay(fields.date)) errors.push({ field: "date", key: "operation_error_date" });
  if (!fields.accountId) errors.push({ field: "account", key: "operation_error_account" });
  return errors;
}

/** The body of the API for a valid form. */
export function operationPayload(fields: OperationFields) {
  return {
    accountId: fields.accountId,
    amount: fields.amount as number,
    date: fields.date,
    description: fields.description.trim(),
    cleared: fields.cleared,
  };
}

/** The message and the field of an error code of the server (or "network"). */
export function operationErrorKey(code: string): { field: OperationField | null; key: string } {
  switch (code) {
    case "currency_mismatch":
    case "currency_locked":
      return { field: "account", key: "operation_error_currency" };
    case "account_not_found":
      return { field: "account", key: "operation_error_account_gone" };
    case "invalid_amount":
      return { field: "amount", key: "operation_error_amount" };
    case "invalid_description":
      return { field: "description", key: "operation_error_description_empty" };
    case "invalid_date":
      return { field: "date", key: "operation_error_date" };
    case "operation_not_found":
      return { field: null, key: "operation_error_gone" };
    default:
      return { field: null, key: "error_generic" };
  }
}
