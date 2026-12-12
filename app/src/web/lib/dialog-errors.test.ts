import { describe, expect, test } from "bun:test";
import { failureOf } from "./dialog-errors";

describe("failureOf", () => {
  test("a date refused by a scoped write puts the form back on its date", () => {
    const f = failureOf("slot_taken", false);
    expect(f.backToForm).toBe(true);
    expect(f.error).toEqual({ field: "date", key: "recur_error_slot_taken" });
    expect(f.focus).toBe("error");
  });

  test("a scope error without a field stays a banner, with no focus", () => {
    expect(failureOf("invalid_scope", false)).toMatchObject({ backToForm: false, error: null, formError: "recur_error_scope", focus: null });
  });

  test("a rule error that belongs to an input focuses it and shows the banner", () => {
    expect(failureOf("invalid_interval", false)).toMatchObject({ backToForm: true, repeatField: "interval", focus: "repeat", formError: "recur_error_interval" });
  });

  test("a rule error on the first date is a field error; one without a field is a banner", () => {
    expect(failureOf("start_beyond_horizon", false)).toMatchObject({ error: { field: "date", key: "recur_error_start_beyond" }, focus: "error" });
    expect(failureOf("too_many_occurrences", false)).toMatchObject({ backToForm: false, formError: "recur_error_too_many", focus: null });
  });

  test("a transfer error without a field is a banner, the focus still goes to the first error", () => {
    const generic = failureOf("something_else", true);
    expect(generic.error).toBeNull();
    expect(generic.formError).not.toBeNull();
    expect(generic.focus).toBe("error");
  });

  test("a category or a payee gone asks for a reload before the form shows again", () => {
    expect(failureOf("category_gone", false).drops).toEqual(["level"]);
    expect(failureOf("payee_gone", false).drops).toEqual(["payee"]);
    expect(failureOf("description_or_payee_required", false).drops).toEqual(["payee-if-gone"]);
    expect(failureOf("category_gone", true).drops).toEqual([]);
  });
});
