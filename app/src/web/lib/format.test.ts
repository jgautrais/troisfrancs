import { expect, test } from "bun:test";
import { formatAmount, formatDate, formatDateTime } from "./format";

const nbsp = /[  ]/g;
const norm = (s: string) => s.replace(nbsp, " ");

test("amounts use the grouping and decimal marks of the language", () => {
  expect(formatAmount(123450, "en", "EUR")).toBe("€1,234.50");
  expect(norm(formatAmount(123450, "fr", "EUR"))).toBe("1 234,50 €");
});

test("negative amounts keep their sign", () => {
  expect(formatAmount(-300, "en", "EUR")).toBe("−€3.00");
  expect(norm(formatAmount(-300, "fr", "EUR"))).toBe("−3,00 €");
});

test("dates follow the order of the language, in UTC", () => {
  const d = new Date("2026-03-05T12:00:00Z");
  expect(formatDate(d, "en")).toBe("Mar 5, 2026");
  expect(formatDate(d, "fr")).toBe("5 mars 2026");
});

test("a date string is accepted", () => {
  expect(formatDate("2026-12-25", "fr")).toBe("25 déc. 2026");
});

test("an instant is told in figures, day first, on a 24-hour clock", () => {
  const at = "2026-03-05T23:07:00.000Z";
  for (const locale of ["en", "fr"] as const) {
    expect(formatDateTime(at, locale, "UTC")).toBe("05/03/2026 23:07");
    expect(formatDateTime(at, locale, "Europe/Paris")).toBe("06/03/2026 00:07");
  }
});
