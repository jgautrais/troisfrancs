import { expect, test } from "bun:test";
import { attachment, csvAmount, csvLine, csvText, exportFileName } from "./export-format";

test("amount: the decimals of the currency, the mark of the language, a plain ASCII minus, no grouping", () => {
  expect(csvAmount(-123456789, "EUR", "fr")).toBe("-1234567,89");
  expect(csvAmount(-123456789, "EUR", "en")).toBe("-1234567.89");
  expect(csvAmount(5, "EUR", "fr")).toBe("0,05");
  expect(csvAmount(-5, "EUR", "en")).toBe("-0.05");
  expect(csvAmount(0, "EUR", "en")).toBe("0.00");
  expect(csvAmount(-1500, "JPY", "fr")).toBe("-1500");
  expect(csvAmount(1234, "KWD", "en")).toBe("1.234");
});

test("text: a formula start gets an apostrophe, for each of the characters", () => {
  for (const first of ["=", "+", "-", "@", "\t", "\r"]) expect(csvText(`${first}1+1`)).toBe(`'${first}1+1`);
  expect(csvText("a=1")).toBe("a=1");
  expect(csvText("")).toBe("");
  expect(csvText(null)).toBe("");
});

test("line: quotes around a separator, a quote or a line break, CRLF at the end", () => {
  expect(csvLine(["a;b", 'say "hi"', "two\nlines", "cr\rhere", "a,b", "plain", ""], "fr")).toBe('"a;b";"say ""hi""";"two\nlines";"cr\rhere";a,b;plain;\r\n');
  expect(csvLine(["a;b", "a,b"], "en")).toBe('a;b,"a,b"\r\n');
});

test("file name: forbidden and control characters removed, `workspace` when nothing is left", () => {
  expect(exportFileName('Été / 2026: "a\\b" <c>|d?*\u0000\n 🎉', "-transactions-2026-03-01.csv")).toBe("Été  2026 ab cd 🎉-transactions-2026-03-01.csv");
  expect(exportFileName('///"?', "-2026-03-01.json")).toBe("workspace-2026-03-01.json");
});

test("Content-Disposition: an ASCII fallback and the exact name in UTF-8", () => {
  expect(attachment("Été (l'an) 🎉-2026.json")).toBe(
    "attachment; filename=\"Ete (l'an) _-2026.json\"; filename*=UTF-8''%C3%89t%C3%A9%20%28l%27an%29%20%F0%9F%8E%89-2026.json",
  );
  // A lone surrogate cannot be encoded: it is replaced, never an exception.
  expect(attachment("a\ud800.json")).toBe("attachment; filename=\"a_.json\"; filename*=UTF-8''a%EF%BF%BD.json");
});
