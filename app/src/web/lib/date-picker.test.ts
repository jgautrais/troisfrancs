import { expect, test } from "bun:test";
import { addMonths, clampDay, dayName, isDisabled, monthGrid, monthTitle, moveDay, weekdayNames } from "./date-picker";

test("a month grid has six weeks of seven days, Monday first, neighbours marked", () => {
  const grid = monthGrid(2026, 12); // 1 December 2026 is a Tuesday
  expect(grid).toHaveLength(6);
  for (const week of grid) expect(week).toHaveLength(7);
  expect(grid[0]![0]).toEqual({ iso: "2026-11-30", day: 30, inMonth: false });
  expect(grid[0]![1]).toEqual({ iso: "2026-12-01", day: 1, inMonth: true });
  expect(grid[4]![3]!.iso).toBe("2026-12-31");
  expect(grid[4]![3]!.inMonth).toBe(true);
  expect(grid[5]![0]).toEqual({ iso: "2027-01-04", day: 4, inMonth: false });
});

test("a month that starts on a Monday has no day of the month before, and February 2027 fits four weeks", () => {
  expect(monthGrid(2026, 6)[0]![0]).toEqual({ iso: "2026-06-01", day: 1, inMonth: true });
  const feb = monthGrid(2027, 2); // 1 February 2027 is a Monday, 28 days
  expect(feb[0]![0]!.iso).toBe("2027-02-01");
  expect(feb[3]![6]!.iso).toBe("2027-02-28");
  expect(feb[4]![0]!.inMonth).toBe(false);
});

test("a leap year gives 29 February", () => {
  const days = monthGrid(2028, 2).flat().filter((d) => d.inMonth);
  expect(days).toHaveLength(29);
});

test("months are added with the day cut to the end of a shorter month, across years", () => {
  expect(addMonths("2027-03-31", -1)).toBe("2027-02-28");
  expect(addMonths("2028-03-31", -1)).toBe("2028-02-29");
  expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  expect(addMonths("2026-01-15", -1)).toBe("2025-12-15");
  expect(addMonths("2026-12-15", 12)).toBe("2027-12-15");
});

test("arrows move by day and week", () => {
  expect(moveDay("2026-12-31", "ArrowRight", false)).toBe("2027-01-01");
  expect(moveDay("2026-12-01", "ArrowLeft", false)).toBe("2026-11-30");
  expect(moveDay("2026-12-10", "ArrowDown", false)).toBe("2026-12-17");
  expect(moveDay("2026-12-10", "ArrowUp", false)).toBe("2026-12-03");
});

test("Home and End go to Monday and Sunday of the week", () => {
  expect(moveDay("2026-12-10", "Home", false)).toBe("2026-12-07"); // Thursday
  expect(moveDay("2026-12-10", "End", false)).toBe("2026-12-13");
  expect(moveDay("2026-12-07", "Home", false)).toBe("2026-12-07");
  expect(moveDay("2026-12-13", "End", false)).toBe("2026-12-13");
});

test("PageUp and PageDown move by month, with Shift by year", () => {
  expect(moveDay("2026-12-31", "PageDown", false)).toBe("2027-01-31");
  expect(moveDay("2026-03-31", "PageDown", false)).toBe("2026-04-30");
  expect(moveDay("2026-12-10", "PageUp", false)).toBe("2026-11-10");
  expect(moveDay("2028-02-29", "PageDown", true)).toBe("2029-02-28");
  expect(moveDay("2026-12-10", "PageUp", true)).toBe("2025-12-10");
});

test("another key does not move", () => {
  expect(moveDay("2026-12-10", "a", false)).toBeUndefined();
});

test("a move stays inside min and max", () => {
  expect(moveDay("2026-12-10", "ArrowLeft", false, "2026-12-10")).toBe("2026-12-10");
  expect(moveDay("2026-12-10", "PageDown", false, undefined, "2026-12-20")).toBe("2026-12-20");
  expect(moveDay("2026-12-10", "PageUp", true, "2026-06-01", "2026-12-20")).toBe("2026-06-01");
  expect(moveDay("2026-12-10", "Home", false, "2026-12-09")).toBe("2026-12-09");
});

test("bounds are included and optional", () => {
  expect(isDisabled("2026-12-09", "2026-12-10", "2026-12-20")).toBe(true);
  expect(isDisabled("2026-12-10", "2026-12-10", "2026-12-20")).toBe(false);
  expect(isDisabled("2026-12-20", "2026-12-10", "2026-12-20")).toBe(false);
  expect(isDisabled("2026-12-21", "2026-12-10", "2026-12-20")).toBe(true);
  expect(isDisabled("2026-12-21")).toBe(false);
  expect(isDisabled("2026-12-21", "", "")).toBe(false);
  expect(clampDay("2026-12-21", "", "2026-12-20")).toBe("2026-12-20");
  expect(clampDay("2026-12-05", "2026-12-10", undefined)).toBe("2026-12-10");
  expect(clampDay("2026-12-15", "2026-12-10", "2026-12-20")).toBe("2026-12-15");
});

test("names follow the language, Monday first", () => {
  expect(weekdayNames("fr").map((d) => d.short)).toEqual(["lun", "mar", "mer", "jeu", "ven", "sam", "dim"]);
  expect(weekdayNames("fr")[0]!.long).toBe("lundi");
  expect(weekdayNames("en")[6]!.long).toBe("Sunday");
  expect(monthTitle("2026-12-15", "fr")).toBe("décembre 2026");
  expect(monthTitle("2026-12-15", "en")).toBe("December 2026");
  expect(dayName("2026-12-01", "fr")).toBe("mardi 1 décembre 2026");
});
