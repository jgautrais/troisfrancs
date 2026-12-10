import { expect, test } from "bun:test";
import { dayBefore, endAfterOccurrences, firstOpenSlot, horizonOf, isSettled, slotAt, slotsUntil, type RecurrenceRule } from "./recurrence";

const rule = (r: Partial<RecurrenceRule> & Pick<RecurrenceRule, "start" | "frequency">): RecurrenceRule => ({ interval: 1, end: null, ...r });

test("daily and weekly rules step by their interval", () => {
  expect(slotsUntil(rule({ start: "2026-12-30", frequency: "day" }), "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  expect(slotsUntil(rule({ start: "2026-12-10", frequency: "day", interval: 3 }), "2026-12-20")).toEqual(["2026-12-10", "2026-12-13", "2026-12-16", "2026-12-19"]);
  expect(slotsUntil(rule({ start: "2026-12-10", frequency: "week", interval: 2 }), "2027-01-31")).toEqual(["2026-12-10", "2026-12-24", "2027-01-07", "2027-01-21"]);
});

test("a monthly rule anchored on the 31st falls on the last day of short months and comes back to the 31st", () => {
  const slots = slotsUntil(rule({ start: "2027-01-31", frequency: "month" }), "2027-06-30");
  expect(slots).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30"]);
  expect(slotAt(rule({ start: "2028-01-31", frequency: "month" }), 1)).toBe("2028-02-29");
  expect(slotAt(rule({ start: "2026-01-30", frequency: "month" }), 1)).toBe("2026-02-28");
});

test("a monthly rule with an interval crosses years", () => {
  expect(slotsUntil(rule({ start: "2026-11-15", frequency: "month", interval: 2 }), "2027-07-01")).toEqual(["2026-11-15", "2027-01-15", "2027-03-15", "2027-05-15"]);
  expect(slotAt(rule({ start: "2026-12-31", frequency: "month", interval: 12 }), 2)).toBe("2028-12-31");
});

test("29 February falls on 28 February in other years and on the 29th when the year has one", () => {
  const r = rule({ start: "2028-02-29", frequency: "year" });
  expect([0, 1, 2, 3, 4].map((i) => slotAt(r, i))).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  expect(slotAt(rule({ start: "2028-02-29", frequency: "year", interval: 2 }), 2)).toBe("2032-02-29");
  expect(slotAt(rule({ start: "2028-02-29", frequency: "month", interval: 12 }), 1)).toBe("2029-02-28");
});

test("the end date is included and nothing comes after it", () => {
  expect(slotsUntil(rule({ start: "2026-12-01", frequency: "month", end: "2027-02-01" }), "2030-12-31")).toEqual(["2026-12-01", "2027-01-01", "2027-02-01"]);
  expect(slotsUntil(rule({ start: "2026-12-01", frequency: "month", end: "2027-01-31" }), "2030-12-31")).toEqual(["2026-12-01", "2027-01-01"]);
});

test("a start after the limit has no slot", () => {
  expect(slotsUntil(rule({ start: "2030-01-01", frequency: "day" }), "2027-12-31")).toEqual([]);
});

test("after N occurrences is the date of the Nth", () => {
  expect(endAfterOccurrences({ start: "2026-12-31", frequency: "month", interval: 1 }, 1)).toBe("2026-12-31");
  expect(endAfterOccurrences({ start: "2026-12-31", frequency: "month", interval: 1 }, 3)).toBe("2027-02-28");
  expect(endAfterOccurrences({ start: "2026-12-10", frequency: "week", interval: 2 }, 4)).toBe("2027-01-21");
  const r = rule({ start: "2026-12-31", frequency: "month", end: endAfterOccurrences({ start: "2026-12-31", frequency: "month", interval: 1 }, 5) });
  expect(slotsUntil(r, "2040-01-01")).toHaveLength(5);
});

test("the horizon is the end of the next calendar year", () => {
  expect(horizonOf("2026-12-10")).toBe("2027-12-31");
  expect(horizonOf("2027-01-01")).toBe("2028-12-31");
});

test("a yearly rule runs to the horizon, a daily one fills two years", () => {
  expect(slotsUntil(rule({ start: "2026-12-10", frequency: "year" }), horizonOf("2026-12-10"))).toEqual(["2026-12-10", "2027-12-10"]);
  expect(slotsUntil(rule({ start: "2026-12-10", frequency: "day" }), horizonOf("2026-12-10"))).toHaveLength(387);
});

test("a rule that keeps an anchor day past its start still aims at it (a split on 28 February of a rule anchored on the 31st)", () => {
  const rule = { start: "2027-02-28", frequency: "month", interval: 1, end: null, anchorDay: 31 } as const;
  expect(slotsUntil(rule, "2027-05-31")).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
  expect(slotAt({ start: "2027-02-28", frequency: "year", interval: 1, anchorDay: 29 }, 1)).toBe("2028-02-29");
  expect(slotAt({ start: "2027-02-28", frequency: "week", interval: 1, anchorDay: 29 }, 1)).toBe("2027-03-07");
});

test("Settled means dated before today or Cleared; today itself is open", () => {
  expect(isSettled({ date: "2026-12-09", cleared: false }, "2026-12-10")).toBe(true);
  expect(isSettled({ date: "2026-12-10", cleared: false }, "2026-12-10")).toBe(false);
  expect(isSettled({ date: "2027-03-01", cleared: true }, "2026-12-10")).toBe(true);
});

test("the first open slot skips the Settled ones, a Cleared future one included, and follows dates", () => {
  const o = (date: string, slot = date, cleared = false) => ({ date, slot, cleared });
  expect(firstOpenSlot([o("2026-11-30"), o("2026-12-31"), o("2027-01-31")], "2026-12-10")).toBe("2026-12-31");
  expect(firstOpenSlot([o("2026-12-10"), o("2027-01-10")], "2026-12-10")).toBe("2026-12-10");
  expect(firstOpenSlot([o("2026-12-31", "2026-12-31", true), o("2027-01-31")], "2026-12-10")).toBe("2027-01-31");
  // An Occurrence moved ahead of its neighbour is the first, and the split falls on its slot.
  expect(firstOpenSlot([o("2027-01-31"), o("2026-12-20", "2027-02-28")], "2026-12-10")).toBe("2027-02-28");
  expect(firstOpenSlot([o("2026-11-30")], "2026-12-10")).toBeUndefined();
  expect(firstOpenSlot([], "2026-12-10")).toBeUndefined();
  // A single Occurrence.
  expect(firstOpenSlot([o("2027-01-31")], "2026-12-10")).toBe("2027-01-31");
});

test("the day before crosses months, years and leap days", () => {
  expect(dayBefore("2027-03-01")).toBe("2027-02-28");
  expect(dayBefore("2028-03-01")).toBe("2028-02-29");
  expect(dayBefore("2027-01-01")).toBe("2026-12-31");
});
