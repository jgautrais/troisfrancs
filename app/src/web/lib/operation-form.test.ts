import { describe, expect, test } from "bun:test";
import {
  DESCRIPTION_MAX,
  compatibleAccounts,
  newOperationFields,
  operationErrorKey,
  operationFields,
  operationPayload,
  validateOperationForm,
} from "./operation-form";

const eur = (id: string) => ({ id, name: id, color: "blue", currency: "EUR", openingBalance: 0 });
const usd = (id: string) => ({ id, name: id, color: "blue", currency: "USD", openingBalance: 0 });

describe("defaults of a new operation", () => {
  test("today, negative sign (an empty amount keeps it), not cleared, the account of the page", () => {
    expect(newOperationFields("2026-12-01", "acc1")).toEqual({
      date: "2026-12-01", description: "", accountId: "acc1", amount: null, negative: true, cleared: false,
    });
  });
});

describe("editing", () => {
  test("starts from the stored values", () => {
    expect(operationFields({ id: "o", accountId: "a", amount: -1250, date: "2026-11-30", description: "Café", cleared: true })).toEqual({
      date: "2026-11-30", description: "Café", accountId: "a", amount: -1250, negative: true, cleared: true,
    });
  });
});

describe("accounts offered", () => {
  const accounts = [eur("a"), usd("b"), eur("c")];
  test("a new operation can go to any account", () => {
    expect(compatibleAccounts(accounts, null).map((a) => a.id)).toEqual(["a", "b", "c"]);
  });
  test("an edited one only to accounts of the same currency", () => {
    expect(compatibleAccounts(accounts, "a").map((a) => a.id)).toEqual(["a", "c"]);
    expect(compatibleAccounts(accounts, "b").map((a) => a.id)).toEqual(["b"]);
  });
  test("an unknown account offers them all", () => {
    expect(compatibleAccounts(accounts, "zzz")).toHaveLength(3);
  });
});

describe("validation", () => {
  const ok = { date: "2026-12-01", description: "Café", accountId: "a", amount: -1250, negative: true, cleared: false };
  test("a valid form has no error", () => {
    expect(validateOperationForm(ok)).toEqual([]);
  });
  test("errors come in the order of the form: amount, description, date, account", () => {
    expect(validateOperationForm({ ...ok, amount: 0, description: "  ", date: "", accountId: "" })).toEqual([
      { field: "amount", key: "operation_error_amount" },
      { field: "description", key: "operation_error_description_empty" },
      { field: "date", key: "operation_error_date" },
      { field: "account", key: "operation_error_account" },
    ]);
  });
  test("an empty amount is refused", () => {
    expect(validateOperationForm({ ...ok, amount: null })[0].field).toBe("amount");
  });
  test("200 characters pass, 201 do not", () => {
    expect(validateOperationForm({ ...ok, description: "x".repeat(DESCRIPTION_MAX) })).toEqual([]);
    expect(validateOperationForm({ ...ok, description: "x".repeat(DESCRIPTION_MAX + 1) })).toEqual([
      { field: "description", key: "operation_error_description_long" },
    ]);
  });
  test("a day that does not exist is refused", () => {
    expect(validateOperationForm({ ...ok, date: "2026-02-30" })[0].field).toBe("date");
  });
});

describe("payload", () => {
  test("12,50 with the negative sign is -1250, the description is trimmed", () => {
    expect(operationPayload({ date: "2026-12-01", description: " Café ", accountId: "a", amount: -1250, negative: true, cleared: true })).toEqual({
      accountId: "a", amount: -1250, date: "2026-12-01", description: "Café", cleared: true,
    });
  });
});

describe("server errors", () => {
  test("map to a message and the field", () => {
    expect(operationErrorKey("currency_mismatch")).toEqual({ field: "account", key: "operation_error_currency" });
    expect(operationErrorKey("account_not_found")).toEqual({ field: "account", key: "operation_error_account_gone" });
    expect(operationErrorKey("balance_out_of_range")).toEqual({ field: "amount", key: "operation_error_balance_range" });
    expect(operationErrorKey("invalid_amount")).toEqual({ field: "amount", key: "operation_error_amount" });
    expect(operationErrorKey("operation_not_found")).toEqual({ field: null, key: "operation_error_gone" });
    expect(operationErrorKey("network")).toEqual({ field: null, key: "error_generic" });
    expect(operationErrorKey("whatever")).toEqual({ field: null, key: "error_generic" });
  });
});
