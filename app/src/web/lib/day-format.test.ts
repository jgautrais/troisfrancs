import { expect, test } from "bun:test";
import { formatDayLong, formatDayShort } from "./day-format";

test("a day header is long, in the language of the app", () => {
  expect(formatDayLong("2026-12-01", "fr")).toBe("mardi 1 décembre");
  expect(formatDayLong("2026-12-01", "en")).toMatch(/^Tuesday,? 1 December$/);
});

test("a day in a row is numeric with two digits", () => {
  expect(formatDayShort("2026-12-01", "fr")).toBe("01/12/2026");
  expect(formatDayShort("2026-12-01", "en")).toBe("01/12/2026");
});

test("the calendar day is never shifted by a time zone", () => {
  expect(formatDayShort("2026-01-01", "fr")).toBe("01/01/2026");
  expect(formatDayLong("2026-12-31", "fr")).toBe("jeudi 31 décembre");
});

test("a day header shows the year only when it is not the current year", () => {
  expect(formatDayLong("2027-12-24", "fr", "2026-12-10")).toBe("vendredi 24 décembre 2027");
  expect(formatDayLong("2027-12-24", "en", "2026-12-10")).toMatch(/^Friday,? 24 December 2027$/);
  expect(formatDayLong("2025-12-24", "fr", "2026-12-10")).toBe("mercredi 24 décembre 2025");
  expect(formatDayLong("2026-12-24", "fr", "2026-12-10")).toBe("jeudi 24 décembre");
});
