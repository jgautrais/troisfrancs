import { SWATCH_KEYS, type SwatchKey } from "./workspace-form";

export const ACCOUNT_NAME_MAX = 40;
export const ACCOUNTS_MAX = 50;
export const DEFAULT_CURRENCY = "EUR";

interface Named {
  id: string;
  name: string;
  color: string;
}

export type AccountNameError = "account_error_empty" | "account_error_too_long" | "account_error_taken";

/** Why a name cannot be used, or null. `ownId` is the account being edited: it may keep its name, case changes included. */
export function validateAccountName(name: string, accounts: { id: string; name: string }[], ownId?: string): AccountNameError | null {
  const clean = name.trim();
  if (clean.length === 0) return "account_error_empty";
  if (clean.length > ACCOUNT_NAME_MAX) return "account_error_too_long";
  const lower = clean.toLowerCase();
  if (accounts.some((a) => a.id !== ownId && a.name.toLowerCase() === lower)) return "account_error_taken";
  return null;
}

export const accountLimitReached = (accounts: unknown[]) => accounts.length >= ACCOUNTS_MAX;

/** The first swatch, in palette order, that no account of the workspace uses; the first one when all are used (like the server). */
export function firstUnusedAccountSwatch(accounts: { color: string }[]): SwatchKey {
  return SWATCH_KEYS.find((key) => !accounts.some((a) => a.color === key)) ?? SWATCH_KEYS[0];
}

/** The currency proposed for a new account: the one of the account created last in the workspace, else EUR. */
export const defaultCurrency = (lastCurrency: string | null | undefined) => lastCurrency || DEFAULT_CURRENCY;

/** The deletion confirmation: the typed name must equal the account name (surrounding spaces and case ignored: names are unique without case). */
export const accountConfirmationMatches = (typed: string, name: string) => typed.trim().toLowerCase() === name.toLowerCase();

/** Message key for an error code returned by `/api/workspaces/:id/accounts`. */
export function accountErrorKey(code: string | undefined) {
  switch (code) {
    case "invalid_name":
      return "account_error_name_invalid";
    case "invalid_currency":
      return "account_error_currency_invalid";
    case "invalid_color":
      return "account_error_color_invalid";
    case "currency_locked":
      return "account_error_currency_locked";
    case "name_taken":
      return "account_error_taken";
    case "limit_reached":
      return "account_error_limit";
    case "name_mismatch":
      return "account_error_mismatch";
    case "account_not_found":
      return "account_error_gone";
    case "invalid_opening_balance":
      return "account_error_balance";
    default:
      return "error_generic";
  }
}

export interface AccountFields {
  name: string;
  color: string;
  currency: string;
  /** Minor units, null while the field is empty. */
  openingBalance: number | null;
}

export type FormError = AccountNameError | "account_error_limit" | "account_error_balance_empty";

/** First problem of a creation or edition form, or null. Editing an account never hits the limit. */
export function validateAccountForm(fields: AccountFields, accounts: Named[], ownId?: string): FormError | null {
  if (!ownId && accountLimitReached(accounts)) return "account_error_limit";
  const nameError = validateAccountName(fields.name, accounts, ownId);
  if (nameError) return nameError;
  if (fields.openingBalance === null) return "account_error_balance_empty";
  return null;
}

/** The body sent to the API: trimmed name, integer minor units. */
export function accountPayload(fields: AccountFields) {
  return { name: fields.name.trim(), color: fields.color, currency: fields.currency, openingBalance: fields.openingBalance as number };
}

/** The fields of an account created from its name alone (accounts page): first free colour, the currency of the last account created (else EUR), opening balance 0. */
export function newAccountFields(name: string, accounts: { color: string }[], lastCurrency: string | null | undefined): AccountFields {
  return { name, color: firstUnusedAccountSwatch(accounts), currency: defaultCurrency(lastCurrency), openingBalance: 0 };
}
