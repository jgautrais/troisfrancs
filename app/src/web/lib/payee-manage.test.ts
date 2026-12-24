import { describe, expect, test } from "bun:test";
import {
  PAYEES_MAX,
  PAYEE_NAME_MAX,
  RAIL_FROM,
  cleanPayeeName,
  deleteBody,
  groupByInitial,
  opsKey,
  payeeDeleted,
  payeeErrorKey,
  payeeMerged,
  payeeSaved,
  schedulesKey,
  searchPayees,
  validatePayeeName,
  type PayeeNode,
} from "./payee-manage";

const payee = (id: string, name: string, operationCount = 0, unlabelledCount = 0): PayeeNode => ({ id, name, defaultCategoryId: null, defaultSubcategoryId: null, defaultCategoryOffer: true, operationCount, unlabelledCount, scheduleCount: 0 });

describe("name cleaning and validation", () => {
  test("trims and collapses spaces", () => {
    expect(cleanPayeeName("  Café   du \t coin ")).toBe("Café du coin");
  });
  test("empty and blank are refused", () => {
    expect(validatePayeeName("", [])).toBe("payee_error_empty");
    expect(validatePayeeName("   ", [])).toBe("payee_error_empty");
  });
  test("100 characters pass, 101 do not", () => {
    expect(validatePayeeName("a".repeat(PAYEE_NAME_MAX), [])).toBeNull();
    expect(validatePayeeName(`  ${"a".repeat(PAYEE_NAME_MAX)} `, [])).toBeNull();
    expect(validatePayeeName("a".repeat(PAYEE_NAME_MAX + 1), [])).toBe("payee_error_too_long");
  });
  test("a duplicate is refused without case nor accents, except the payee itself", () => {
    const list = [payee("1", "Café")];
    expect(validatePayeeName("cafe", list)).toBe("payee_error_taken");
    expect(validatePayeeName(" CAFÉ ", list)).toBe("payee_error_taken");
    expect(validatePayeeName("cafe", list, "1")).toBeNull();
    expect(validatePayeeName("Thé", list)).toBeNull();
    // Equivalence of the database (unaccent): "Bjørn" is "Bjorn", "Straße" is "Strasse".
    expect(validatePayeeName("Bjorn", [{ id: "2", name: "Bjørn" }])).toBe("payee_error_taken");
    expect(validatePayeeName("STRASSE", [{ id: "2", name: "Straße" }])).toBe("payee_error_taken");
  });
});

describe("search", () => {
  const list = [payee("1", "Café du coin"), payee("2", "Boulangerie"), payee("3", "ÉCOLE")];
  test("contains, case and accents ignored", () => {
    expect(searchPayees(list, "cafe").map((p) => p.id)).toEqual(["1"]);
    expect(searchPayees(list, "ECOLE").map((p) => p.id)).toEqual(["3"]);
    expect(searchPayees(list, "du c").map((p) => p.id)).toEqual(["1"]);
    expect(searchPayees(list, "e").map((p) => p.id)).toEqual(["1", "2", "3"]);
  });
  test("a blank query keeps the list; no match gives nothing", () => {
    expect(searchPayees(list, "  ")).toBe(list);
    expect(searchPayees(list, "zzz")).toEqual([]);
  });
});

describe("directory groups", () => {
  test("grouped by initial, accents folded, others at the end", () => {
    const groups = groupByInitial([payee("1", "7-Eleven"), payee("2", "Àlex"), payee("3", "Alice"), payee("4", "Émile"), payee("5", "Zoé"), payee("6", "-tiret")]);
    expect(groups.map((g) => [g.letter, g.payees.map((p) => p.id)])).toEqual([
      ["A", ["2", "3"]],
      ["E", ["4"]],
      ["Z", ["5"]],
      ["", ["1", "6"]],
    ]);
  });
  test("the rail starts at 40 payees", () => {
    expect(RAIL_FROM).toBe(40);
  });
});

describe("list state", () => {
  const list = [payee("1", "Boulangerie"), payee("2", "Café")];
  test("created and renamed payees take their place in name order", () => {
    expect(payeeSaved(list, payee("3", "Appart")).map((p) => p.id)).toEqual(["3", "1", "2"]);
    expect(payeeSaved(list, payee("1", "Zèbre")).map((p) => p.id)).toEqual(["2", "1"]);
    expect(payeeSaved(list, payee("2", "cafe", 4))[1].operationCount).toBe(4);
  });
  test("a deleted payee goes", () => {
    expect(payeeDeleted(list, "1").map((p) => p.id)).toEqual(["2"]);
  });
  test("the limit", () => {
    expect(PAYEES_MAX).toBe(1000);
  });
});

describe("delete sentences", () => {
  test("none, one, many; the second sentence only with unlabelled operations", () => {
    expect(deleteBody(0, 0)).toEqual([{ key: "payee_delete_none", params: {} }]);
    expect(deleteBody(1, 0)).toEqual([{ key: "payee_delete_one", params: {} }]);
    expect(deleteBody(1, 1)).toEqual([{ key: "payee_delete_one", params: {} }, { key: "payee_delete_kept_one", params: {} }]);
    expect(deleteBody(3, 0)).toEqual([{ key: "payee_delete_many", params: { count: 3 } }]);
    expect(deleteBody(3, 2)).toEqual([{ key: "payee_delete_many", params: { count: 3 } }, { key: "payee_delete_kept_many", params: {} }]);
  });
});

describe("plural and errors", () => {
  test("zero is singular in French only", () => {
    expect(opsKey(0, "fr")).toBe("payee_ops_one");
    expect(opsKey(0, "en")).toBe("payee_ops_many");
    expect(opsKey(1, "en")).toBe("payee_ops_one");
    expect(opsKey(2, "fr")).toBe("payee_ops_many");
  });
  test("error codes to message keys", () => {
    expect(payeeErrorKey("name_taken")).toBe("payee_error_taken");
    expect(payeeErrorKey("invalid_name")).toBe("payee_error_too_long");
    expect(payeeErrorKey("limit_reached")).toBe("payee_error_limit");
    expect(payeeErrorKey("payee_not_found")).toBe("payee_error_gone");
    expect(payeeErrorKey("payee_used_by_schedule")).toBe("payee_error_schedule");
    expect(payeeErrorKey("network")).toBe("payee_error_generic");
  });
});

describe("merge", () => {
  test("the merged payee leaves the list and the kept one takes its new counts", () => {
    const list = [payee("1", "Bakery", 2), payee("2", "Bread shop", 3), payee("3", "Candle")];
    expect(payeeMerged(list, "1", payee("2", "Bread shop", 5))).toEqual([payee("2", "Bread shop", 5), payee("3", "Candle")]);
  });
  test("recurrences are counted like transactions: zero is singular in French only", () => {
    expect([0, 1, 2].map((n) => schedulesKey(n, "fr"))).toEqual(["payee_schedules_one", "payee_schedules_one", "payee_schedules_many"]);
    expect([0, 1, 2].map((n) => schedulesKey(n, "en"))).toEqual(["payee_schedules_many", "payee_schedules_one", "payee_schedules_many"]);
  });
  test("each refusal of the merge has its own message", () => {
    expect(["same_payee", "invalid_target", "payee_not_found"].map(payeeErrorKey)).toEqual(["payee_error_same", "payee_error_target", "payee_error_gone"]);
  });
});
