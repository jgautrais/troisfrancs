import { isValidMinor } from "../../shared/money";
import type { Account } from "./accounts";
import { isValidDay as isDay } from "../../shared/day";
import { NOT_FILED, type Filing } from "./category-manage";
import type { OperationBody } from "./operations-api";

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
  /** The amount is approximate; pointing the operation confirms it. */
  estimated: boolean;
  /** Category and subcategory; both null when the operation has none. */
  filing: Filing;
  /** The payee chosen, null for none. */
  payeeId: string | null;
}

export interface OperationValues {
  id: string;
  accountId: string;
  amount: number;
  date: string;
  /** Null when the operation has a payee and no description. */
  description: string | null;
  cleared: boolean;
  /** The amount is approximate; absent from an answer that predates the flag. */
  estimated?: boolean;
  categoryId: string | null;
  subcategoryId: string | null;
  payeeId: string | null;
  /** The name of the payee, to draw the row without a second request. */
  payeeName: string | null;
  /** The recurrence this operation is an occurrence of; null or absent for an ordinary operation. */
  scheduleId?: string | null;
  /** The date this occurrence was planned for, whatever its `date` became. */
  slot?: string | null;
  /** An occurrence changed on its own: it no longer follows its recurrence. */
  exception?: boolean;
}

/** What an operation is called in a sentence (pointing, announcements): its description, else the name of its payee. */
export const operationText = (o: { description: string | null; payeeName: string | null }): string => o.description?.trim() || o.payeeName || "";

/** How a row of a list draws its text: payee and description (the thread), the payee alone, or the description alone. */
export interface Thread {
  payee: string | null;
  description: string | null;
  /** "Payee · description" as one string, for `title`. */
  title: string;
}

export function threadOf(o: { description: string | null; payeeName: string | null }): Thread {
  const description = o.description?.trim() || null;
  const payee = o.payeeName || null;
  return { payee, description, title: payee && description ? `${payee} · ${description}` : (payee ?? description ?? "") };
}

/** A new operation: today (the day of the browser), an expense until the sign is flipped, not cleared. */
export const newOperationFields = (today: string, accountId: string): OperationFields => ({
  date: today,
  description: "",
  accountId,
  amount: null,
  negative: true,
  cleared: false,
  estimated: false,
  filing: NOT_FILED,
  payeeId: null,
});

export const operationFields = (o: OperationValues): OperationFields => ({
  date: o.date,
  description: o.description ?? "",
  accountId: o.accountId,
  amount: o.amount,
  negative: o.amount < 0,
  cleared: o.cleared,
  estimated: o.estimated === true,
  filing: { categoryId: o.categoryId, subcategoryId: o.subcategoryId },
  payeeId: o.payeeId,
});

/** Whether two filings differ: an edit sends the category only when it changed (an untouched one cannot fail). */
export const filingChanged = (a: Filing, b: Filing): boolean => a.categoryId !== b.categoryId || a.subcategoryId !== b.subcategoryId;

/** The accounts an operation can be moved to: all of them for a new one, those of the same currency when editing. */
export function compatibleAccounts<T extends Account>(accounts: T[], editedAccountId: string | null): T[] {
  const current = editedAccountId === null ? undefined : accounts.find((a) => a.id === editedAccountId);
  return current ? accounts.filter((a) => a.currency === current.currency) : accounts;
}

export type OperationField = "amount" | "payee" | "description" | "category" | "date" | "account";
export interface FieldError {
  field: OperationField;
  key: string;
}

/** Errors in the order of the dialog's fields (amount, description, date, account); a payee or a description is needed. */
export function validateOperationForm(fields: OperationFields): FieldError[] {
  const errors: FieldError[] = [];
  if (fields.amount === null || fields.amount === 0 || !isValidMinor(fields.amount)) errors.push({ field: "amount", key: "operation_error_amount" });
  const description = fields.description.trim();
  if (description.length === 0 && !fields.payeeId) errors.push({ field: "description", key: "operation_error_description_or_payee" });
  else if (description.length > DESCRIPTION_MAX) errors.push({ field: "description", key: "operation_error_description_long" });
  if (!isDay(fields.date)) errors.push({ field: "date", key: "operation_error_date" });
  if (!fields.accountId) errors.push({ field: "account", key: "operation_error_account" });
  return errors;
}

/** What an edit compares the form with: the stored filing and payee. */
export type Stored = Filing & { payeeId: string | null; description?: string | null; estimated?: boolean };

/**
 * The body of the API for a valid form. A new operation sends its category, payee and estimated flag only when it has one; an edit
 * sends each (null to clear) only when it differs from the stored one. A blank description goes as null.
 */
export function operationPayload(fields: OperationFields): OperationBody;
export function operationPayload(fields: OperationFields, stored: Stored): Partial<OperationBody>;
export function operationPayload(fields: OperationFields, stored?: Stored) {
  const body: {
    accountId: string;
    amount: number;
    date: string;
    description?: string | null;
    cleared: boolean;
    estimated?: boolean;
    categoryId?: string | null;
    subcategoryId?: string | null;
    payeeId?: string | null;
  } = {
    accountId: fields.accountId,
    amount: fields.amount as number,
    date: fields.date,
    description: fields.description.trim() || null,
    cleared: fields.cleared,
  };
  // The flag goes when it is set (a new item) or changed (an edit); pointing drops it on the server.
  if (stored ? fields.estimated !== (stored.estimated === true) : fields.estimated) body.estimated = fields.estimated;
  if (stored ? filingChanged(fields.filing, stored) : fields.filing.categoryId !== null) {
    body.categoryId = fields.filing.categoryId;
    body.subcategoryId = fields.filing.subcategoryId;
  }
  // An edit that leaves the description as stored does not send it: the stored one may have changed under the form
  // (a payee deleted meanwhile gives its name to an operation without description).
  if (stored && stored.description !== undefined && body.description === (stored.description?.trim() || null)) delete body.description;
  if (stored ? fields.payeeId !== stored.payeeId : fields.payeeId !== null) body.payeeId = fields.payeeId;
  return body;
}

/** The body of an undo: the values of the deleted operation, with its filing and payee when it had them. */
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

/**
 * The same body for an undo whose payee is gone (422 `payee_gone`): without the payee, and with its name as the
 * description when the operation had none (it must keep one of the two).
 */
export function withoutPayee<T extends { description: string | null; payeeId?: string | null }>(body: T, payeeName: string | null): T {
  const { payeeId: _p, ...rest } = body;
  return { ...rest, description: body.description || payeeName } as T;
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
      return { field: "description", key: "operation_error_description_long" };
    case "description_or_payee_required":
      return { field: "description", key: "operation_error_description_or_payee" };
    case "payee_gone":
    case "invalid_payee":
      return { field: "payee", key: "operation_error_payee_gone" };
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
