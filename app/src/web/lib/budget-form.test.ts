import { describe, expect, test } from "bun:test";
import { createBody, defaultAccount, fieldsOf, monthChoices, reviseBody, validateBudgetForm, type BudgetFields } from "./budget-form";
import type { Budget } from "./budgets-page";

const base: BudgetFields = { target: "c:food", currency: "EUR", period: "month", amount: 50000, projected: false, accountId: null, month: "2026-12", active: true };

describe("monthChoices", () => {
  test("the current month then the future ones, across the new year, never a past one", () => {
    const list = monthChoices("2026-11-20", undefined, 4);
    expect(list).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });
  test("a Budget that starts later raises the first choice", () => {
    expect(monthChoices("2026-11-20", "2027-03", 2)).toEqual(["2027-03", "2027-04"]);
    expect(monthChoices("2026-11-20", "2026-01", 1)).toEqual(["2026-11"]);
  });
});

describe("validateBudgetForm", () => {
  test("a category is required at creation only", () => {
    expect(validateBudgetForm({ ...base, target: "" }, false, 1).map((e) => e.field)).toEqual(["category"]);
    expect(validateBudgetForm({ ...base, target: "" }, true, 1)).toEqual([]);
  });
  test("an amount above zero", () => {
    expect(validateBudgetForm({ ...base, amount: null }, false, 1)[0]).toEqual({ field: "amount", key: "budget_error_amount" });
    expect(validateBudgetForm({ ...base, amount: 0 }, false, 1)).toHaveLength(1);
  });
  test("projected needs an account", () => {
    expect(validateBudgetForm({ ...base, projected: true }, false, 1).map((e) => e.field)).toEqual(["account"]);
    expect(validateBudgetForm({ ...base, projected: true, accountId: "a" }, false, 1)).toEqual([]);
  });
});

describe("bodies", () => {
  test("creation of a category Budget, not projected: no account", () => {
    expect(createBody(base, "2026-12-14")).toEqual({ categoryId: "food", currency: "EUR", period: "month", startMonth: "2026-12", amount: 50000, projected: false, active: true, today: "2026-12-14" });
  });
  test("creation on a subcategory, projected", () => {
    expect(createBody({ ...base, target: "s:out", projected: true, accountId: "a" }, "2026-12-14")).toMatchObject({ subcategoryId: "out", projected: true, accountId: "a" });
    expect(createBody({ ...base, target: "s:out" }, "t")).not.toHaveProperty("categoryId");
  });
  test("a revision carries the month of effect and no locked field", () => {
    expect(reviseBody({ ...base, projected: true, accountId: "a" }, "t")).toEqual({ month: "2026-12", amount: 50000, active: true, projected: true, accountId: "a", today: "t" });
    expect(reviseBody(base, "t")).not.toHaveProperty("accountId");
  });
});

describe("fieldsOf", () => {
  const b: Budget = { id: "b", categoryId: "food", subcategoryId: null, currency: "EUR", period: "year", startMonth: "2026-01", revisions: [
    { month: "2026-01", amount: 100, active: true, projected: true, accountId: "a" },
    { month: "2026-06", amount: 200, active: false, projected: false, accountId: null },
  ] };
  test("what is in force at the month of effect", () => {
    expect(fieldsOf(b, "2026-12")).toMatchObject({ target: "c:food", period: "year", amount: 200, active: false, projected: false });
    expect(fieldsOf(b, "2026-03")).toMatchObject({ amount: 100, projected: true, accountId: "a" });
  });
  test("before its start: the first revision", () => {
    expect(fieldsOf({ ...b, startMonth: "2027-01", revisions: [{ ...b.revisions[0]!, month: "2027-01" }] }, "2027-01").amount).toBe(100);
  });
});

describe("defaultAccount", () => {
  test("the first account of the currency", () => {
    expect(defaultAccount([{ id: "u", currency: "USD" }, { id: "e", currency: "EUR" }], "EUR")).toBe("e");
    expect(defaultAccount([], "EUR")).toBeNull();
  });
});
