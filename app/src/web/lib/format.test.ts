import { expect, test } from "bun:test";
import { formatAmount, formatDate } from "./format";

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
