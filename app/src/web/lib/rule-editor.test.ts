import { describe, expect, test } from "bun:test";
import type { ScheduleValues } from "./operations-api";
import { ruleEditorValues, transferRuleContent } from "./rule-editor";

const schedule = {
  id: "s1", accountId: "a1", targetAccountId: "a2", amount: 1250, description: null, payeeId: "p1", categoryId: "c1", subcategoryId: null,
  frequency: "week", interval: 2, endDate: "2027-01-01", startDate: "2026-12-01", anchorDay: 1, estimated: true,
} as unknown as ScheduleValues;

describe("ruleEditorValues", () => {
  test("the form takes the content of the Schedule and the first date still to come", () => {
    const v = ruleEditorValues(schedule, "2026-12-15");
    expect(v).toMatchObject({ date: "2026-12-15", description: "", account: "a1", source: "a1", target: "a2", amount: 1250, payeeId: "p1", estimated: true });
    expect(v.filing).toEqual({ categoryId: "c1", subcategoryId: null });
    expect(v.repeat).toMatchObject({ frequency: "week", interval: "2", endKind: "date", endDate: "2027-01-01" });
  });

  test("a Schedule that is not a transfer has no target", () => {
    expect(ruleEditorValues({ ...schedule, targetAccountId: null }, "2026-12-15").target).toBe("");
  });
});

describe("transferRuleContent", () => {
  test("a blank description goes as null", () => {
    expect(transferRuleContent({ source: "a1", target: "a2", amount: 5, description: "  " })).toEqual({ sourceAccountId: "a1", targetAccountId: "a2", amount: 5, description: null });
  });
});
