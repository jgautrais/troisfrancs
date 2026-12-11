import { describe, expect, test } from "bun:test";
import { ruleFieldsOfSchedule, ruleSentenceStart, scheduleBody, scopeBody, scopeErrorKey, scopeOptions, type ScheduleRule, type ScopeCounts } from "./recurrence-scope";

const open: ScopeCounts = {
  settled: false, scheduleId: "s1", slot: "2027-01-05", occurrence: { count: 1 },
  following: { count: 11, exceptions: 2 }, upcoming: null, schedule: { count: 11, exceptions: 2, settled: 4 },
};
const settled: ScopeCounts = { ...open, settled: true, following: null, upcoming: { count: 11, exceptions: 2, from: "2027-01-05" } };

describe("scopeOptions", () => {
  test("an open occurrence: this one, then this one and the following, exceptions counted", () => {
    expect(scopeOptions(open)).toEqual([
      { scope: "occurrence", count: 1, disabled: false },
      { scope: "following", count: 11, disabled: false },
    ]);
  });
  test("a settled one: this one, then the upcoming ones (not counting itself)", () => {
    expect(scopeOptions(settled)).toEqual([
      { scope: "occurrence", count: 1, disabled: false },
      { scope: "upcoming", count: 11, disabled: false },
    ]);
  });
  test("a settled one with none after it: the second card is disabled", () => {
    expect(scopeOptions({ ...settled, upcoming: null })[1]).toEqual({ scope: "upcoming", count: 0, disabled: true });
  });
  test("the last open occurrence still offers itself as 'and the following'", () => {
    expect(scopeOptions({ ...open, following: { count: 1, exceptions: 0 } })[1]).toEqual({ scope: "following", count: 1, disabled: false });
  });
});

describe("scopeBody", () => {
  test("an ordinary operation sends no scope", () => {
    expect(scopeBody({ amount: -5 }, null, "2026-12-10")).toEqual({ amount: -5 });
  });
  test("the scope 'occurrence' carries no date, the other two carry the browser's today", () => {
    expect(scopeBody({ amount: -5 }, "occurrence", "2026-12-10")).toEqual({ amount: -5, scope: "occurrence" });
    expect(scopeBody({ amount: -5 }, "following", "2026-12-10")).toEqual({ amount: -5, scope: "following", today: "2026-12-10" });
    expect(scopeBody({ amount: -5 }, "upcoming", "2026-12-10")).toEqual({ amount: -5, scope: "upcoming", today: "2026-12-10" });
  });
});

const schedule: ScheduleRule = { frequency: "month", interval: 1, startDate: "2026-01-31", anchorDay: 31, endDate: null, estimated: true };

describe("the rule of a Schedule in the form", () => {
  test("fields: no end, or an end date", () => {
    expect(ruleFieldsOfSchedule(schedule)).toEqual({ frequency: "month", interval: "1", endKind: "none", endDate: "", count: "12" });
    expect(ruleFieldsOfSchedule({ ...schedule, frequency: "week", interval: 2, endDate: "2030-03-14" })).toEqual({ frequency: "week", interval: "2", endKind: "date", endDate: "2030-03-14", count: "12" });
  });
  test("the sentence starts on the anchor day of a monthly rule, on the start Date otherwise", () => {
    expect(ruleSentenceStart(schedule)).toBe("2000-01-31");
    expect(ruleSentenceStart({ ...schedule, startDate: "2026-02-28" })).toBe("2000-01-31");
    expect(ruleSentenceStart({ ...schedule, frequency: "week", startDate: "2026-03-05" })).toBe("2026-03-05");
  });
});

describe("scheduleBody", () => {
  const fields = { frequency: "week" as const, interval: "2", endKind: "count" as const, endDate: "", count: "5" };
  test("rule, default, today; start Date only when it moved; no end is an explicit null", () => {
    expect(scheduleBody({ amount: -100 }, fields, false, undefined, "2026-12-10")).toEqual({ amount: -100, frequency: "week", interval: 2, occurrences: 5, estimated: false, today: "2026-12-10" });
    expect(scheduleBody({}, { ...fields, endKind: "none" }, true, "2027-02-01", "2026-12-10")).toEqual({ frequency: "week", interval: 2, endDate: null, estimated: true, startDate: "2027-02-01", today: "2026-12-10" });
    expect(scheduleBody({}, { ...fields, endKind: "date", endDate: "2028-01-01" }, true, undefined, "2026-12-10").endDate).toBe("2028-01-01");
  });
});

describe("scopeErrorKey", () => {
  test("codes of the scoped writes", () => {
    expect(scopeErrorKey("start_in_past")).toEqual({ field: "date", key: "recur_error_start_past" });
    expect(scopeErrorKey("no_upcoming_occurrence")).toEqual({ field: null, key: "recur_error_no_upcoming" });
    expect(scopeErrorKey("scope_not_applicable")).toEqual({ field: null, key: "recur_error_scope" });
    expect(scopeErrorKey("slot_taken")).toEqual({ field: "date", key: "recur_error_slot_taken" });
    expect(scopeErrorKey("boom")).toBeNull();
  });
});
