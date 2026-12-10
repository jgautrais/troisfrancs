import { describe, expect, test } from "bun:test";
import {
  DESCRIPTION_MAX,
  compatibleAccounts,
  newOperationFields,
  operationErrorKey,
  operationFields,
  operationPayload,
  restorePayload,
  withoutGoneLevel,
  filingChanged,
  validateOperationForm,
  operationText,
  threadOf,
  withoutPayee,
} from "./operation-form";

const eur = (id: string) => ({ id, name: id, color: "blue", currency: "EUR", openingBalance: 0 });
const usd = (id: string) => ({ id, name: id, color: "blue", currency: "USD", openingBalance: 0 });

describe("defaults of a new operation", () => {
  test("today, negative sign (an empty amount keeps it), not cleared, the account of the page", () => {
    expect(newOperationFields("2026-12-01", "acc1")).toEqual({
      date: "2026-12-01", description: "", accountId: "acc1", amount: null, negative: true, cleared: false, estimated: false, filing: { categoryId: null, subcategoryId: null }, payeeId: null,
    });
  });
});

describe("editing", () => {
  test("starts from the stored values", () => {
    expect(operationFields({ id: "o", accountId: "a", amount: -1250, date: "2026-11-30", description: "Café", cleared: true, categoryId: "c1", subcategoryId: "s1", payeeId: "p1", payeeName: "Café du coin" })).toEqual({
      date: "2026-11-30", description: "Café", accountId: "a", amount: -1250, negative: true, cleared: true, estimated: false, filing: { categoryId: "c1", subcategoryId: "s1" }, payeeId: "p1",
    });
    expect(operationFields({ id: "o", accountId: "a", amount: -1, date: "2026-11-30", description: null, cleared: false, categoryId: null, subcategoryId: null, payeeId: "p1", payeeName: "Café" }).description).toBe("");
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
  const ok = { date: "2026-12-01", description: "Café", accountId: "a", amount: -1250, negative: true, cleared: false, estimated: false, filing: { categoryId: null, subcategoryId: null }, payeeId: null };
  test("a valid form has no error", () => {
    expect(validateOperationForm(ok)).toEqual([]);
  });
  test("errors come in the order of the form: amount, description, date, account", () => {
    expect(validateOperationForm({ ...ok, amount: 0, description: "  ", date: "", accountId: "" })).toEqual([
      { field: "amount", key: "operation_error_amount" },
      { field: "description", key: "operation_error_description_or_payee" },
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
    expect(operationPayload({ date: "2026-12-01", description: " Café ", accountId: "a", amount: -1250, negative: true, cleared: true, estimated: false, filing: { categoryId: null, subcategoryId: null }, payeeId: null })).toEqual({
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

describe("the category in the payload", () => {
  const base = { date: "2026-12-01", description: " Café ", accountId: "a", amount: -1250, negative: true, cleared: false, estimated: false, payeeId: null };
  const filed = { categoryId: "c1", subcategoryId: "s1" };
  const unfiled = { categoryId: null, subcategoryId: null };

  test("a new operation without category sends no category", () => {
    expect(operationPayload({ ...base, filing: unfiled })).toEqual({ accountId: "a", amount: -1250, date: "2026-12-01", description: "Café", cleared: false });
  });

  test("a new operation sends both levels", () => {
    expect(operationPayload({ ...base, filing: filed })).toMatchObject({ categoryId: "c1", subcategoryId: "s1" });
    expect(operationPayload({ ...base, filing: { categoryId: "c1", subcategoryId: null } })).toMatchObject({ categoryId: "c1", subcategoryId: null });
  });

  test("an edit sends the category only when it changed, null to clear", () => {
    expect(operationPayload({ ...base, filing: filed }, { ...filed, payeeId: null })).not.toHaveProperty("categoryId");
    expect(operationPayload({ ...base, filing: unfiled }, { ...filed, payeeId: null })).toMatchObject({ categoryId: null, subcategoryId: null });
    expect(operationPayload({ ...base, filing: { categoryId: "c1", subcategoryId: null } }, { ...filed, payeeId: null })).toMatchObject({ categoryId: "c1", subcategoryId: null });
    expect(filingChanged(filed, { ...filed })).toBe(false);
  });

  test("the undo of a deletion sends the filing the operation had", () => {
    const deleted = { id: "o", accountId: "a", amount: -1250, date: "2026-12-01", description: "Café", cleared: true, payeeId: null, payeeName: null, ...filed };
    expect(restorePayload(deleted)).toEqual({ accountId: "a", amount: -1250, date: "2026-12-01", description: "Café", cleared: true, categoryId: "c1", subcategoryId: "s1" });
    expect(restorePayload({ ...deleted, categoryId: null, subcategoryId: null })).not.toHaveProperty("categoryId");
  });

  test("a gone level is dropped from the retry, and told", () => {
    const body = restorePayload({ id: "o", accountId: "a", amount: -1, date: "2026-12-01", description: "x", cleared: false, payeeId: null, payeeName: null, ...filed });
    const noSub = withoutGoneLevel(body, "subcategory_gone")!;
    expect(noSub.dropped).toBe("subcategory");
    expect(noSub.body).toMatchObject({ categoryId: "c1" });
    expect(noSub.body).not.toHaveProperty("subcategoryId");
    const none = withoutGoneLevel(body, "category_gone")!;
    expect(none.dropped).toBe("category");
    expect(none.body).not.toHaveProperty("categoryId");
    expect(none.body).not.toHaveProperty("subcategoryId");
    expect(withoutGoneLevel(body, "network")).toBeNull();
  });

  test("the server's category errors point at the category field", () => {
    for (const code of ["category_gone", "subcategory_gone", "subcategory_mismatch"]) {
      expect(operationErrorKey(code)).toEqual({ field: "category", key: "operation_error_category_gone" });
    }
  });
});

describe("payee or description", () => {
  const ok = { date: "2026-12-01", description: "", accountId: "a", amount: -1250, negative: true, cleared: false, estimated: false, filing: { categoryId: null, subcategoryId: null }, payeeId: null as string | null };

  test("neither is refused under the description, with the new message", () => {
    expect(validateOperationForm({ ...ok, description: "   " })).toEqual([{ field: "description", key: "operation_error_description_or_payee" }]);
  });
  test("a payee alone is enough, a description alone is enough", () => {
    expect(validateOperationForm({ ...ok, payeeId: "p1" })).toEqual([]);
    expect(validateOperationForm({ ...ok, description: "Café" })).toEqual([]);
  });
  test("a description over 200 characters is still refused with a payee", () => {
    expect(validateOperationForm({ ...ok, payeeId: "p1", description: "x".repeat(201) })).toEqual([{ field: "description", key: "operation_error_description_long" }]);
  });
  test("the server's 422 lands under the description, a gone payee under the payee", () => {
    expect(operationErrorKey("description_or_payee_required")).toEqual({ field: "description", key: "operation_error_description_or_payee" });
    expect(operationErrorKey("payee_gone")).toEqual({ field: "payee", key: "operation_error_payee_gone" });
  });
  test("a new operation sends its payee only when it has one, a blank description goes as null", () => {
    expect(operationPayload({ ...ok })).not.toHaveProperty("payeeId");
    expect(operationPayload({ ...ok, payeeId: "p1" })).toMatchObject({ payeeId: "p1", description: null });
  });
  test("an edit sends the payee only when it changed, null to clear", () => {
    const stored = { categoryId: null, subcategoryId: null, payeeId: "p1" };
    expect(operationPayload({ ...ok, description: "x", payeeId: "p1" }, stored)).not.toHaveProperty("payeeId");
    expect(operationPayload({ ...ok, description: "x", payeeId: null }, stored)).toMatchObject({ payeeId: null });
    expect(operationPayload({ ...ok, description: "x", payeeId: "p2" }, stored)).toMatchObject({ payeeId: "p2" });
  });
  test("an edit leaves the description out when it did not change (a blank one is not sent as null)", () => {
    // The payee was deleted meanwhile: the operation took its name as description, the form still shows it blank.
    const stored = { categoryId: null, subcategoryId: null, payeeId: "p1", description: null };
    expect(operationPayload({ ...ok, description: "", payeeId: "p1" }, stored)).not.toHaveProperty("description");
    expect(operationPayload({ ...ok, description: "  Pain ", payeeId: "p1" }, { ...stored, description: "Pain" })).not.toHaveProperty("description");
    expect(operationPayload({ ...ok, description: "Pain", payeeId: "p1" }, stored)).toMatchObject({ description: "Pain" });
    expect(operationPayload({ ...ok, description: "", payeeId: "p1" }, { ...stored, description: "Pain" })).toMatchObject({ description: null });
  });
  test("the undo sends the payee the operation had", () => {
    expect(restorePayload({ id: "o", accountId: "a", amount: -5, date: "2026-12-01", description: null, cleared: false, categoryId: null, subcategoryId: null, payeeId: "p1", payeeName: "Café" })).toMatchObject({ payeeId: "p1", description: null });
  });
  test("a gone payee leaves the retry with its name as the description when there was none", () => {
    expect(withoutPayee<{ description: string | null; payeeId?: string | null }>({ description: null, payeeId: "p1" }, "Café")).toEqual({ description: "Café" });
    expect(withoutPayee<{ description: string | null; payeeId?: string | null }>({ description: "Pain", payeeId: "p1" }, "Café")).toEqual({ description: "Pain" });
  });
});

describe("the text of an operation", () => {
  test("the description, else the payee's name", () => {
    expect(operationText({ description: "Pain", payeeName: "Boulangerie" })).toBe("Pain");
    expect(operationText({ description: null, payeeName: "Boulangerie" })).toBe("Boulangerie");
    expect(operationText({ description: "  ", payeeName: "Boulangerie" })).toBe("Boulangerie");
    expect(operationText({ description: "Pain", payeeName: null })).toBe("Pain");
  });
  test("the thread: payee and description, the payee alone, the description alone", () => {
    expect(threadOf({ description: "Pain", payeeName: "Boulangerie" })).toEqual({ payee: "Boulangerie", description: "Pain", title: "Boulangerie · Pain" });
    expect(threadOf({ description: null, payeeName: "Boulangerie" })).toEqual({ payee: "Boulangerie", description: null, title: "Boulangerie" });
    expect(threadOf({ description: "Pain", payeeName: null })).toEqual({ payee: null, description: "Pain", title: "Pain" });
  });
});

describe("the estimated flag", () => {
  const base = { date: "2026-12-10", description: "Électricité", accountId: "a1", amount: -6200, negative: true, cleared: false, estimated: false, filing: { categoryId: null, subcategoryId: null }, payeeId: null };

  test("a new item sends it only when set", () => {
    expect(operationPayload(base).estimated).toBeUndefined();
    expect(operationPayload({ ...base, estimated: true }).estimated).toBe(true);
  });

  test("an edit sends it only when it changed", () => {
    const stored = { categoryId: null, subcategoryId: null, payeeId: null, description: "Électricité", estimated: true };
    expect(operationPayload({ ...base, estimated: true }, stored).estimated).toBeUndefined();
    expect(operationPayload({ ...base, estimated: false }, stored).estimated).toBe(false);
    expect(operationPayload({ ...base, estimated: true }, { ...stored, estimated: undefined }).estimated).toBe(true);
  });

  test("a stored operation opens with its flag, a new one without", () => {
    expect(newOperationFields("2026-12-10", "a1").estimated).toBe(false);
    const stored = { id: "o1", accountId: "a1", amount: -100, date: "2026-12-10", description: "x", cleared: false, estimated: true, categoryId: null, subcategoryId: null, payeeId: null, payeeName: null };
    expect(operationFields(stored).estimated).toBe(true);
    expect(operationFields({ ...stored, estimated: undefined }).estimated).toBe(false);
  });
});
