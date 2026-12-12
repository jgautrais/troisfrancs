import { describe, expect, test } from "bun:test";
import {
  newTransferFields,
  reconcileTarget,
  targetAccounts,
  transferChanges,
  transferErrorKey,
  transferFields,
  transferFromRow,
  transferPayload,
  transferUndo,
  validateTransferForm,
  type TransferFields,
  type TransferValues,
} from "./transfer-form";

const acc = (id: string, currency = "EUR") => ({ id, name: id, color: "blue", currency, openingBalance: 0 });
const accounts = [acc("a"), acc("b"), acc("c", "USD"), acc("d")];

describe("target accounts", () => {
  test("same currency as the source, never the source itself", () => {
    expect(targetAccounts(accounts, "a").map((x) => x.id)).toEqual(["b", "d"]);
    expect(targetAccounts(accounts, "c")).toEqual([]);
  });
  test("with no source chosen yet, every account is offered", () => {
    expect(targetAccounts(accounts, "").map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
  });
  test("a target that is no longer valid is cleared, a valid one is kept", () => {
    expect(reconcileTarget(accounts, "a", "b")).toBe("b");
    expect(reconcileTarget(accounts, "a", "c")).toBe("");
    expect(reconcileTarget(accounts, "b", "b")).toBe("");
    expect(reconcileTarget(accounts, "", "c")).toBe("c");
    expect(reconcileTarget(accounts, "a", "")).toBe("");
  });
});

describe("validation", () => {
  const ok: TransferFields = { date: "2026-12-01", description: "", sourceId: "a", targetId: "b", amount: 500, cleared: false, estimated: false };
  const fields = (over: Partial<TransferFields>) => validateTransferForm({ ...ok, ...over }, accounts).map((e) => `${e.field}:${e.key}`);
  test("a valid form has no error; the description is optional", () => {
    expect(fields({})).toEqual([]);
  });
  test("the amount is above zero", () => {
    expect(fields({ amount: null })).toEqual(["amount:transfer_error_amount"]);
    expect(fields({ amount: 0 })).toEqual(["amount:transfer_error_amount"]);
    expect(fields({ amount: -5 })).toEqual(["amount:transfer_error_amount"]);
  });
  test("source and target are chosen, different and of one currency", () => {
    expect(fields({ sourceId: "" })).toEqual(["source:operation_error_account"]);
    expect(fields({ targetId: "" })).toEqual(["target:transfer_error_target"]);
    expect(fields({ targetId: "a" })).toEqual(["target:transfer_error_same"]);
    expect(fields({ targetId: "c" })).toEqual(["target:transfer_error_currency"]);
  });
  test("description length and date, in the order of the dialog", () => {
    expect(fields({ description: "x".repeat(201), date: "nope", amount: null })).toEqual([
      "amount:transfer_error_amount",
      "description:operation_error_description_long",
      "date:operation_error_date",
    ]);
  });
});

describe("body of the API", () => {
  const fieldsOf: TransferFields = { date: "2026-12-01", description: "  Épargne ", sourceId: "a", targetId: "b", amount: 500, cleared: true, estimated: false };
  test("a creation sends every field, a blank description as null", () => {
    expect(transferPayload(fieldsOf)).toEqual({ sourceAccountId: "a", targetAccountId: "b", amount: 500, date: "2026-12-01", description: "Épargne", cleared: true });
    expect(transferPayload({ ...fieldsOf, description: "  " }).description).toBeNull();
  });
  const stored: TransferValues = { id: "t", sourceAccountId: "a", targetAccountId: "b", amount: 500, date: "2026-12-01", description: "Épargne", cleared: true };
  test("an edit sends only what changed", () => {
    expect(transferChanges(fieldsOf, stored)).toEqual({});
    expect(transferChanges({ ...fieldsOf, targetId: "d", amount: 700, cleared: false }, stored)).toEqual({ targetAccountId: "d", amount: 700, cleared: false });
    expect(transferChanges({ ...fieldsOf, description: "" }, stored)).toEqual({ description: null });
  });
});

describe("starting values", () => {
  test("a new transfer starts today, with the source of the page, no target, not cleared", () => {
    expect(newTransferFields("2026-12-01", "a")).toEqual({ date: "2026-12-01", description: "", sourceId: "a", targetId: "", amount: null, cleared: false, estimated: false });
    expect(newTransferFields("2026-12-01", "").sourceId).toBe("");
  });
  test("an existing transfer starts from its values", () => {
    const t: TransferValues = { id: "t", sourceAccountId: "a", targetAccountId: "b", amount: 500, date: "2026-12-01", description: null, cleared: true };
    expect(transferFields(t)).toEqual({ date: "2026-12-01", description: "", sourceId: "a", targetId: "b", amount: 500, cleared: true, estimated: false });
  });
});

describe("a transfer from one of its sides", () => {
  const side = { accountId: "a", amount: -500, date: "2026-12-01", description: "Épargne", cleared: false, transfer: { id: "t", counterpartAccountId: "b" } };
  test("the negative side is the source, the positive one the target", () => {
    expect(transferFromRow(side)).toEqual({ id: "t", sourceAccountId: "a", targetAccountId: "b", amount: 500, date: "2026-12-01", description: "Épargne", cleared: false, estimated: false });
    expect(transferFromRow({ ...side, accountId: "b", amount: 500, transfer: { id: "t", counterpartAccountId: "a" } })).toEqual({ id: "t", sourceAccountId: "a", targetAccountId: "b", amount: 500, date: "2026-12-01", description: "Épargne", cleared: false, estimated: false });
  });
});

describe("an occurrence of a recurring transfer", () => {
  test("the dialog value carries the Schedule, the slot, the exception and the row it was opened from", () => {
    const row = { id: "o1", accountId: "b", amount: 500, date: "2026-12-01", description: null, cleared: false, scheduleId: "s1", slot: "2026-12-01", exception: true, transfer: { id: "t", counterpartAccountId: "a" } };
    expect(transferFromRow(row)).toMatchObject({ id: "t", sourceAccountId: "a", targetAccountId: "b", scheduleId: "s1", slot: "2026-12-01", exception: true, operationId: "o1" });
    expect(transferFromRow({ ...row, scheduleId: null })).not.toHaveProperty("scheduleId");
  });
});

describe("error codes", () => {
  test("each code of the API gets a field and a message", () => {
    expect(transferErrorKey("currency_mismatch")).toEqual({ field: "target", key: "transfer_error_currency" });
    expect(transferErrorKey("same_account")).toEqual({ field: "target", key: "transfer_error_same" });
    expect(transferErrorKey("invalid_amount")).toEqual({ field: "amount", key: "transfer_error_amount" });
    expect(transferErrorKey("balance_out_of_range")).toEqual({ field: "amount", key: "operation_error_balance_range" });
    expect(transferErrorKey("transfer_not_found")).toEqual({ field: null, key: "transfer_error_gone" });
    expect(transferErrorKey("account_not_found")).toEqual({ field: null, key: "operation_error_account_gone" });
    expect(transferErrorKey("network")).toEqual({ field: null, key: "error_generic" });
  });
});

describe("the estimated flag of a transfer", () => {
  const fields = { date: "2026-12-10", description: "", sourceId: "a", targetId: "b", amount: 5000, cleared: false, estimated: false };
  const stored = { id: "t1", sourceAccountId: "a", targetAccountId: "b", amount: 5000, date: "2026-12-10", description: null, cleared: false };

  test("a new transfer sends it only when set", () => {
    expect(transferPayload(fields).estimated).toBeUndefined();
    expect(transferPayload({ ...fields, estimated: true }).estimated).toBe(true);
  });

  test("an edit sends it only when it changed", () => {
    expect(transferChanges({ ...fields, estimated: true }, { ...stored, estimated: true })).toEqual({});
    expect(transferChanges({ ...fields, estimated: true }, stored)).toEqual({ estimated: true });
    expect(transferChanges({ ...fields, estimated: false }, { ...stored, estimated: true })).toEqual({ estimated: false });
  });

  test("the dialog opens with the flag of the transfer", () => {
    expect(transferFields({ ...stored, estimated: true }).estimated).toBe(true);
    expect(transferFields(stored).estimated).toBe(false);
    expect(newTransferFields("2026-12-10", "a").estimated).toBe(false);
    expect(transferFromRow({ accountId: "a", amount: -5000, date: "2026-12-10", description: null, cleared: false, estimated: true, transfer: { id: "t1", counterpartAccountId: "b" } }).estimated).toBe(true);
  });
});

describe("transferUndo", () => {
  const stored = { id: "t1", date: "2026-12-01", description: "Épargne", sourceAccountId: "a", targetAccountId: "b", amount: 500, cleared: false, estimated: false, scheduleId: "s1", slot: "2026-12-01", exception: true } as unknown as TransferValues;
  test("puts back the values and the slot an occurrence held in its rule", () => {
    const undo = transferUndo(stored)!;
    expect(undo.restore).toEqual({ scheduleId: "s1", slot: "2026-12-01", exception: true });
    expect(undo.body).toEqual(transferPayload(transferFields(stored)));
  });
  test("a transfer outside a rule has nothing to restore", () => {
    expect(transferUndo({ ...stored, scheduleId: null, slot: null } as unknown as TransferValues)).toBeUndefined();
  });
});
