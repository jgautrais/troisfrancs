import { expect, test } from "bun:test";
import { addDays, isValidDay } from "./day";

test("accepts real calendar days of the years 0001 to 9999", () => {
  for (const day of ["2026-12-01", "2024-02-29", "0001-01-01", "9999-12-31"]) expect(isValidDay(day)).toBe(true);
});

test("refuses what is not a real day, and the year 0000 that the database cannot store", () => {
  for (const day of ["0000-01-01", "0000-12-31", "2026-02-30", "2025-02-29", "2026-13-01", "26-01-01", "2026-1-1", "", 20260101, null])
    expect(isValidDay(day)).toBe(false);
});

test("adding days crosses months and years, and counts leap days", () => {
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  expect(addDays("2026-12-01", 7)).toBe("2026-12-08");
});
