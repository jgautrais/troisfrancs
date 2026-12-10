import { describe, expect, test } from "bun:test";
import { createdSlots, newRepeatFields, repeatBody, repeatErrorKey, ruleHint, ruleSentence, validateRepeat, type RepeatFields, type RuleTexts } from "./recurrence-form";

const fields = (over: Partial<RepeatFields> = {}): RepeatFields => ({ ...newRepeatFields(), ...over });

describe("the default rule", () => {
  test("is every month with no end", () => {
    expect(newRepeatFields()).toMatchObject({ frequency: "month", interval: "1", endKind: "none" });
    expect(validateRepeat(newRepeatFields(), "2026-12-10")).toEqual([]);
  });
});

describe("validation", () => {
  test("the interval is a whole number from 1 to the maximum", () => {
    for (const bad of ["", "0", "-2", "1.5", "abc"]) expect(validateRepeat(fields({ interval: bad }), "2026-12-10")).toEqual([{ field: "interval", key: "recur_error_interval" }]);
    expect(validateRepeat(fields({ interval: "1001" }), "2026-12-10")).toEqual([{ field: "interval", key: "recur_error_interval_max" }]);
    expect(validateRepeat(fields({ interval: "1000" }), "2026-12-10")).toEqual([]);
  });
  test("an end date is required and not before the start", () => {
    expect(validateRepeat(fields({ endKind: "date", endDate: "" }), "2026-12-10")).toEqual([{ field: "endDate", key: "recur_error_end_missing" }]);
    expect(validateRepeat(fields({ endKind: "date", endDate: "2026-12-09" }), "2026-12-10")).toEqual([{ field: "endDate", key: "recur_error_end_before" }]);
    expect(validateRepeat(fields({ endKind: "date", endDate: "2026-12-10" }), "2026-12-10")).toEqual([]);
  });
  test("an occurrence count is a whole number from 1 to the maximum", () => {
    expect(validateRepeat(fields({ endKind: "count", count: "0" }), "2026-12-10")).toEqual([{ field: "count", key: "recur_error_count" }]);
    expect(validateRepeat(fields({ endKind: "count", count: "1001" }), "2026-12-10")).toEqual([{ field: "count", key: "recur_error_count_max" }]);
    expect(validateRepeat(fields({ endKind: "count", count: "12" }), "2026-12-10")).toEqual([]);
  });
  test("the field of a hidden end is not checked", () => {
    expect(validateRepeat(fields({ endKind: "none", endDate: "nope", count: "x" }), "2026-12-10")).toEqual([]);
  });
  test("errors come in the order of the fields", () => {
    expect(validateRepeat(fields({ interval: "0", endKind: "count", count: "0" }), "2026-12-10").map((e) => e.field)).toEqual(["interval", "count"]);
  });
});

describe("body", () => {
  test("no end sends the frequency and the interval only", () => {
    expect(repeatBody(fields(), false)).toEqual({ frequency: "month", interval: 1 });
  });
  test("an end date, a count and the estimated default", () => {
    expect(repeatBody(fields({ frequency: "week", interval: " 2 ", endKind: "date", endDate: "2027-01-01" }), true)).toEqual({ frequency: "week", interval: 2, endDate: "2027-01-01", estimated: true });
    expect(repeatBody(fields({ endKind: "count", count: "6", endDate: "2027-01-01" }), false)).toEqual({ frequency: "month", interval: 1, occurrences: 6 });
  });
});

describe("server errors", () => {
  test("those of the rule go to a field, the others to the form", () => {
    expect(repeatErrorKey("invalid_occurrences")).toEqual({ field: "count", key: "recur_error_count" });
    expect(repeatErrorKey("start_beyond_horizon")?.field).toBe("date");
    expect(repeatErrorKey("too_many_occurrences")?.field).toBeNull();
    expect(repeatErrorKey("nothing")).toBeNull();
  });
});

const texts: RuleTexts = {
  every: (f, n) => `every ${n} ${f}`,
  on: (f, d) => (f === "day" ? null : `on ${d.slice(5)}`),
  end: (k, d, c) => (k === "none" ? "no end" : k === "date" ? `until ${d}` : `${c} times`),
  shortMonth: "(short)",
  leapDay: "(leap)",
};

describe("sentence", () => {
  test("a monthly rule on the day of the start", () => {
    expect(ruleSentence(fields(), "2026-12-05", texts)).toBe("every 1 month, on 12-05, no end");
  });
  test("a daily rule has no day, a count ends it", () => {
    expect(ruleSentence(fields({ frequency: "day", endKind: "count", count: "12" }), "2026-12-05", texts)).toBe("every 1 day, 12 times");
  });
  test("days 29 to 31 and 29 February carry their note", () => {
    expect(ruleSentence(fields(), "2026-01-31", texts)).toContain("on 01-31 (short)");
    expect(ruleSentence(fields({ frequency: "year" }), "2028-02-29", texts)).toContain("on 02-29 (leap)");
    expect(ruleSentence(fields({ frequency: "week" }), "2026-01-31", texts)).not.toContain("(short)");
  });
  test("an invalid field is drawn from the valid part", () => {
    expect(ruleSentence(fields({ interval: "x", endKind: "date", endDate: "" }), "2026-12-05", texts)).toBe("every 1 month, on 12-05, no end");
  });
});

describe("hint and created occurrences", () => {
  test("with no end, nothing is counted", () => {
    expect(ruleHint(fields(), "2026-12-10", "2026-12-10")).toEqual({ total: null, last: null, horizon: "2027-12-31", beyondHorizon: false });
  });
  test("an end within the horizon", () => {
    expect(ruleHint(fields({ endKind: "count", count: "3" }), "2026-12-10", "2026-12-10")).toEqual({ total: 3, last: "2027-02-10", horizon: "2027-12-31", beyondHorizon: false });
  });
  test("an end past the horizon", () => {
    const hint = ruleHint(fields({ endKind: "count", count: "60" }), "2026-12-10", "2026-12-10");
    expect(hint).toMatchObject({ total: 60, last: "2031-11-10", beyondHorizon: true });
  });
  test("created slots stop at the horizon or the end", () => {
    expect(createdSlots(fields(), "2026-12-10", "2026-12-10")).toHaveLength(13);
    expect(createdSlots(fields({ endKind: "count", count: "3" }), "2026-12-10", "2026-12-10")).toHaveLength(3);
    expect(createdSlots(fields(), "", "2026-12-10")).toEqual([]);
  });
});
