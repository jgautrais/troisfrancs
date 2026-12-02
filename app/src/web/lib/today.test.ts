import { expect, test } from "bun:test";
import { localToday } from "./today";

test("the date is the local calendar day, zero padded", () => {
  expect(localToday(new Date(2026, 0, 5, 23, 59, 59))).toBe("2026-01-05");
  expect(localToday(new Date(2026, 11, 31, 0, 0, 0))).toBe("2026-12-31");
});
