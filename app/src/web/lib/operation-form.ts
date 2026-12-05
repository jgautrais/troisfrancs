import { isValidMinor } from "../../shared/money";
import type { Account } from "./accounts";
import { isValidDay as isDay } from "../../shared/day";
import { NOT_FILED, type Filing } from "./category-manage";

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
  /** Category and subcategory; both null when the operation has none. */
  filing: Filing;
}

export interface OperationValues {
  id: string;
  accountId: string;
  amount: number;
  date: string;
  description: string;
  cleared: boolean;
  categoryId: string | null;
  subcategoryId: string | null;
}

/** A new operation: today (the day of the browser), an expense until the sign is flipped, not cleared. */
export const newOperationFields = (today: string, accountId: string): OperationFields => ({
  date: today,
  description: "",
  accountId,
  amount: null,
  negative: true,
  cleared: false,
  filing: NOT_FILED,
});

export const operationFields = (o: OperationValues): OperationFields => ({
  date: o.date,
  description: o.description,
  accountId: o.accountId,
  amount: o.amount,
  negative: o.amount < 0,
  cleared: o.cleared,
  filing: { categoryId: o.categoryId, subcategoryId: o.subcategoryId },
});

/** Whether two filings differ: an edit sends the category only when it changed (an untouched one cannot fail). */
export const filingChanged = (a: Filing, b: Filing): boolean => a.categoryId !== b.categoryId || a.subcategoryId !== b.subcategoryId;

/** The accounts an operation can be moved to: all of them for a new one, those of the same currency when editing. */
export function compatibleAccounts<T extends Account>(accounts: T[], editedAccountId: string | null): T[] {
  const current = editedAccountId === null ? undefined : accounts.find((a) => a.id === editedAccountId);
  return current ? accounts.filter((a) => a.currency === current.currency) : accounts;
}

export type OperationField = "amount" | "description" | "category" | "date" | "account";
export interface FieldError {
  field: OperationField;
  key: string;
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

/**
 * The body of the API for a valid form. A new operation sends its category only when it has one; an edit sends it
 * (both ids, null to clear) only when it differs from the stored one.
 */
export function operationPayload(fields: OperationFields, stored?: Filing) {
  const body: { accountId: string; amount: number; date: string; description: string; cleared: boolean; categoryId?: string | null; subcategoryId?: string | null } = {
    accountId: fields.accountId,
    amount: fields.amount as number,
    date: fields.date,
    description: fields.description.trim(),
    cleared: fields.cleared,
  };
  if (stored ? filingChanged(fields.filing, stored) : fields.filing.categoryId !== null) {
    body.categoryId = fields.filing.categoryId;
    body.subcategoryId = fields.filing.subcategoryId;
  }
  return body;
}

/** The body of an undo: the values of the deleted operation, with its filing when it had one. */
export function restorePayload(o: OperationValues) {
  return operationPayload({ ...operationFields(o), negative: o.amount < 0 });
}

/**
 * The same body without the level the server says is gone (422 `category_gone` drops both, `subcategory_gone` and
 * `subcategory_mismatch` the subcategory), and which level was dropped; null when the code is not about the filing.
 */
export function withoutGoneLevel<T extends { categoryId?: string | null; subcategoryId?: string | null }>(body: T, code: string): { body: T; dropped: "category" | "subcategory" } | null {
  if (code === "category_gone") {
    const { categoryId: _c, subcategoryId: _s, ...rest } = body;
    return { body: rest as T, dropped: "category" };
  }
  if (code === "subcategory_gone" || code === "subcategory_mismatch") {
    const { subcategoryId: _s, ...rest } = body;
    return { body: rest as T, dropped: "subcategory" };
  }
  return null;
}

/** The message and the field of an error code of the server (or "network"). */
export function operationErrorKey(code: string): { field: OperationField | null; key: string } {
  switch (code) {
    case "currency_mismatch":
    case "currency_locked":
      return { field: "account", key: "operation_error_currency" };
    case "account_not_found":
      return { field: "account", key: "operation_error_account_gone" };
    case "balance_out_of_range":
      return { field: "amount", key: "operation_error_balance_range" };
    case "invalid_amount":
      return { field: "amount", key: "operation_error_amount" };
    case "invalid_description":
      return { field: "description", key: "operation_error_description_empty" };
    case "invalid_date":
      return { field: "date", key: "operation_error_date" };
    case "category_gone":
    case "subcategory_gone":
    case "subcategory_mismatch":
      return { field: "category", key: "operation_error_category_gone" };
    case "operation_not_found":
      return { field: null, key: "operation_error_gone" };
    default:
      return { field: null, key: "error_generic" };
  }
}
