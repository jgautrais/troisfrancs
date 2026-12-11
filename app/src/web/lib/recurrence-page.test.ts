import { describe, expect, test } from "bun:test";
import type { RuleTexts } from "./recurrence-form";
import { confirmCounts, isEnded, pageErrorKey, scheduleEnd, scheduleFrequency, scheduleLabel, scheduleSubline, sortSchedules, type ScheduleItem } from "./recurrence-page";

const item = (over: Partial<ScheduleItem> = {}): ScheduleItem => ({
  id: "s", accountId: "a", amount: -75000, description: "Loyer", payeeId: null, categoryId: null, subcategoryId: null,
  payeeName: null, categoryName: null, subcategoryName: null, nextDate: "2027-01-05", upcoming: 11, exceptions: 0, settled: 4,
  frequency: "month", interval: 1, startDate: "2026-02-05", anchorDay: 5, endDate: null, estimated: false, ...over,
});

const texts: RuleTexts = {
  every: (f, n) => (n === 1 ? `Every ${f}` : `Every ${n} ${f}s`),
  on: (f, day) => (f === "day" ? null : f === "week" ? `on ${day}` : `on day ${Number(day.slice(8))}`),
  end: (kind, date, count) => (kind === "date" ? `until ${date}` : kind === "count" ? `${count} occurrences` : "no end"),
  shortMonth: "(short months: last day)",
  leapDay: "(leap)",
};

describe("sortSchedules", () => {
  test("nearest next date first, the ended rules last, the latest to end first among them", () => {
    const order = sortSchedules([
      item({ id: "old", nextDate: null, upcoming: 0, endDate: "2026-06-01" }),
      item({ id: "later", nextDate: "2027-02-01" }),
      item({ id: "recent", nextDate: null, upcoming: 0, endDate: "2026-11-30" }),
      item({ id: "soon", nextDate: "2026-12-12" }),
    ]).map((s) => s.id);
    expect(order).toEqual(["soon", "later", "recent", "old"]);
  });
  test("the same date is told apart by the label, accents and case ignored", () => {
    const order = sortSchedules([item({ id: "b", description: "Zèbre" }), item({ id: "a", description: "assurance" })]).map((s) => s.id);
    expect(order).toEqual(["a", "b"]);
  });
  test("does not change its input", () => {
    const input = [item({ id: "x", nextDate: "2027-03-01" }), item({ id: "y", nextDate: "2027-01-01" })];
    sortSchedules(input);
    expect(input.map((s) => s.id)).toEqual(["x", "y"]);
  });
});

describe("labels", () => {
  test("the description names the rule, the payee when there is none", () => {
    expect(scheduleLabel(item())).toBe("Loyer");
    expect(scheduleLabel(item({ description: null, payeeName: "EDF" }))).toBe("EDF");
    expect(scheduleLabel(item({ description: "  ", payeeName: "EDF" }))).toBe("EDF");
  });
  test("the sub-line holds the payee (when it is not the label) then the category", () => {
    expect(scheduleSubline(item({ payeeName: "Agence", categoryName: "Logement", subcategoryName: "Loyer" }))).toBe("Agence · Logement › Loyer");
    expect(scheduleSubline(item({ description: null, payeeName: "EDF", categoryName: "Logement" }))).toBe("Logement");
    expect(scheduleSubline(item({ targetAccountId: "b" }), "Virement")).toBe("Virement");
    expect(scheduleSubline(item({ targetAccountId: "b", description: null }), "Virement")).toBe("");
    expect(scheduleLabel(item({ description: null, payeeName: null }), "Virement")).toBe("Virement");
    expect(scheduleSubline(item())).toBe("");
  });
});

describe("frequency and end", () => {
  test("the frequency is the rule sentence without its end", () => {
    expect(scheduleFrequency(item(), texts)).toBe("Every month, on day\u00a05");
    expect(scheduleFrequency(item({ frequency: "day" }), texts)).toBe("Every day");
  });
  test("a monthly rule that started on a short month still reads its anchor day", () => {
    expect(scheduleFrequency(item({ startDate: "2027-02-28", anchorDay: 31 }), texts)).toBe("Every month, on day\u00a031 (short months: last day)");
  });
  test("a French day number keeps its article on the same line", () => {
    const fr: RuleTexts = { ...texts, on: (_f, day) => `le ${Number(day.slice(8))}` };
    expect(scheduleFrequency(item({ startDate: "2026-02-15", anchorDay: 15 }), fr)).toBe("Every month, le\u00a015");
  });
  test("the end is a date or none", () => {
    expect(scheduleEnd(item(), texts)).toBe("no end");
    expect(scheduleEnd(item({ endDate: "2030-03-14" }), texts)).toBe("until 2030-03-14");
  });
});

test("a rule with no next date is ended", () => {
  expect(isEnded(item())).toBe(false);
  expect(isEnded(item({ nextDate: null }))).toBe(true);
});

test("the confirmation counts the open occurrences that go and the settled ones that stay", () => {
  expect(confirmCounts(item({ upcoming: 11, settled: 4 }))).toEqual({ upcoming: 11, settled: 4 });
});

test("error codes map to message keys", () => {
  expect(pageErrorKey("schedule_not_found")).toBe("recur_page_error_gone");
  expect(pageErrorKey("no_upcoming_occurrence")).toBe("recur_page_error_ended");
  expect(pageErrorKey("network")).toBe("recur_page_error_generic");
});
