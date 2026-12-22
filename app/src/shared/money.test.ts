import { describe, expect, test } from "bun:test";
import {
  MAX_MINOR,
  currencyDigits,
  formatAmount,
  formatAmountPlain,
  formatAmountSpoken,
  formatAmountWhole,
  isValidMinor,
  minorBoundsError,
  parseAmount,
  tokenize,
} from "./money";

const minor = (input: string, currency = "EUR") => {
  const r = parseAmount(input, "fr", currency);
  return r.ok ? r.minor : r.error;
};

describe("currencyDigits", () => {
  test("comes from the platform", () => {
    expect(currencyDigits("EUR")).toBe(2);
    expect(currencyDigits("USD")).toBe(2);
    expect(currencyDigits("JPY")).toBe(0);
    expect(currencyDigits("KWD")).toBe(3);
    expect(currencyDigits("BHD")).toBe(3);
  });
});

describe("parseAmount", () => {
  test("comma and point are decimal separators", () => {
    expect(minor("1234,56")).toBe(123456);
    expect(minor("1234.56")).toBe(123456);
    expect(minor("12,5")).toBe(1250);
    expect(minor("12")).toBe(1200);
    expect(minor("0,05")).toBe(5);
    expect(minor(",5")).toBe(50);
    expect(minor("12,")).toBe(1200);
  });
  test("spaces, thin and no-break included, are ignored", () => {
    expect(minor("1 234,56")).toBe(123456);
    expect(minor("1 234,56")).toBe(123456);
    expect(minor("1 234,56")).toBe(123456);
    expect(minor("  12,5  ")).toBe(1250);
  });
  test("both minus signs, leading", () => {
    expect(minor("-12,5")).toBe(-1250);
    expect(minor("−12,5")).toBe(-1250);
    expect(minor("- 12,5")).toBe(-1250);
  });
  test("negative zero is zero", () => {
    expect(Object.is(minor("-0") as number, 0)).toBe(true);
    expect(Object.is(minor("−0,00") as number, 0)).toBe(true);
  });
  test("empty is refused", () => {
    expect(minor("")).toBe("empty");
    expect(minor("   ")).toBe("empty");
    expect(minor("-")).toBe("empty");
  });
  test("not a number is refused", () => {
    for (const bad of ["abc", "12a", "1,2,3", "1.234,56", "12-3", "12+3", "--1", "1e3", "٣", "€12", ","]) {
      expect(minor(bad)).toBe("invalid");
    }
  });
  test("no more decimals than the currency", () => {
    expect(minor("12,345")).toBe("too-many-decimals");
    expect(minor("12,5", "JPY")).toBe("too-many-decimals");
    expect(minor("12,0", "JPY")).toBe("too-many-decimals");
    expect(minor("1500", "JPY")).toBe(1500);
    expect(minor("1,234", "KWD")).toBe(1234);
    expect(minor("1,2345", "KWD")).toBe("too-many-decimals");
  });
  test("bounds are inclusive", () => {
    expect(minor("10000000000,00")).toBe(MAX_MINOR);
    expect(minor("-10000000000,00")).toBe(-MAX_MINOR);
    expect(minor("10000000000,01")).toBe("out-of-range");
    expect(minor("1000000000000", "JPY")).toBe(MAX_MINOR);
    expect(minor("1000000000001", "JPY")).toBe("out-of-range");
    expect(minor("99999999999999999999999")).toBe("out-of-range");
    expect(minor("0000000012")).toBe(1200);
  });
  test("an invalid currency throws", () => {
    expect(() => parseAmount("1", "en", "nope")).toThrow(RangeError);
  });
  test("tokenizer is a separate step", () => {
    expect(tokenize("-1 2,5")).toEqual([
      { kind: "sign", negative: true },
      { kind: "digits", text: "12" },
      { kind: "separator" },
      { kind: "digits", text: "5" },
    ]);
  });
});

describe("formatAmount", () => {
  const norm = (s: string) => s.replace(/ /g, "<nnbsp>").replace(/ /g, "<nbsp>");
  test("en and fr", () => {
    expect(formatAmount(123456, "en", "EUR")).toBe("€1,234.56");
    expect(norm(formatAmount(123456, "fr", "EUR"))).toBe("1<nnbsp>234,56<nbsp>€");
  });
  test("negative uses U+2212", () => {
    expect(formatAmount(-300, "en", "EUR")).toBe("−€3.00");
    expect(formatAmount(-300, "fr", "EUR")).toContain("−3,00");
    expect(formatAmount(-300, "fr", "EUR")).not.toContain("-");
  });
  test("zero has no sign", () => {
    expect(formatAmount(0, "en", "EUR")).toBe("€0.00");
    expect(formatAmount(-0, "en", "EUR")).toBe("€0.00");
  });
  test("JPY has no decimals, KWD three", () => {
    expect(formatAmount(1500, "en", "JPY")).toBe("¥1,500");
    expect(formatAmount(1234, "en", "KWD")).toContain("1.234");
  });
  test("USD in French", () => {
    expect(norm(formatAmount(123456, "fr", "USD"))).toBe("1<nnbsp>234,56<nbsp>$US");
  });
  test("exact up to the bound", () => {
    expect(formatAmount(MAX_MINOR, "en", "EUR")).toBe("€10,000,000,000.00");
    expect(formatAmount(1, "en", "EUR")).toBe("€0.01");
  });
  test("a total above the input bound is still displayed, up to the largest safe integer", () => {
    expect(formatAmount(1.2e12, "en", "EUR")).toBe("€12,000,000,000.00");
    expect(formatAmount(MAX_MINOR + 1, "en", "EUR")).toBe("€10,000,000,000.01");
    expect(formatAmountSpoken(-(MAX_MINOR + 1), "en", "EUR")).toContain("minus");
    expect(formatAmount(Number.MAX_SAFE_INTEGER, "en", "EUR")).toBe("€90,071,992,547,409.91");
  });
  test("refuses a decimal or an unsafe amount", () => {
    expect(() => formatAmount(12.5, "en", "EUR")).toThrow(RangeError);
    expect(() => formatAmount(Number.MAX_SAFE_INTEGER + 1, "en", "EUR")).toThrow(RangeError);
    expect(() => formatAmount(NaN, "en", "EUR")).toThrow(RangeError);
  });
});

describe("formatAmountSpoken", () => {
  test("reads the sign and the currency name", () => {
    expect(formatAmountSpoken(-123456, "fr", "EUR").replace(/[  ]/g, " ")).toBe("moins 1 234,56 euros");
    expect(formatAmountSpoken(-123456, "en", "EUR")).toBe("minus 1,234.56 euros");
    expect(formatAmountSpoken(123456, "en", "EUR")).toBe("1,234.56 euros");
    expect(formatAmountSpoken(0, "en", "EUR")).toBe("0.00 euros");
  });
});

describe("bounds", () => {
  test("isValidMinor / minorBoundsError", () => {
    expect(isValidMinor(0)).toBe(true);
    expect(isValidMinor(-MAX_MINOR)).toBe(true);
    expect(isValidMinor(MAX_MINOR + 1)).toBe(false);
    expect(isValidMinor(1.5)).toBe(false);
    expect(isValidMinor("12")).toBe(false);
    expect(isValidMinor(null)).toBe(false);
    expect(minorBoundsError(1.5)).toBe("not-integer");
    expect(minorBoundsError(MAX_MINOR + 1)).toBe("out-of-range");
    expect(minorBoundsError(5)).toBeNull();
  });
});

describe("round trip", () => {
  const values = [0, 1, -1, 5, 99, 100, 123456, -123456, 100000, 999999999999, MAX_MINOR, -MAX_MINOR];
  for (const currency of ["EUR", "USD", "JPY", "KWD", "BHD"]) {
    for (const locale of ["en", "fr"]) {
      test(`${currency} ${locale}`, () => {
        for (const x of values) {
          expect(parseAmount(formatAmountPlain(x, locale, currency), locale, currency)).toEqual({ ok: true, minor: x });
        }
      });
    }
  }
});

describe("formatAmountPlain grouping option", () => {
  test("groups thousands on request, and parseAmount reads it back", () => {
    expect(formatAmountPlain(123456, "fr", "EUR", { grouping: true })).toBe("1\u202f234,56");
    expect(formatAmountPlain(-123456, "en", "EUR", { grouping: true })).toBe("−1,234.56");
    expect(formatAmountPlain(123456, "fr", "EUR")).toBe("1234,56");
    expect(parseAmount(formatAmountPlain(-123456, "fr", "EUR", { grouping: true }), "fr", "EUR")).toEqual({ ok: true, minor: -123456 });
  });
});

describe("formatAmountWhole", () => {
  test("no decimals, same grouping as formatAmount, rounded half up from the exact decimal value", () => {
    expect(formatAmountWhole(123456, "fr", "EUR")).toBe("1\u202f235\u00a0€");
    expect(formatAmountWhole(123456, "en", "EUR")).toBe("€1,235");
    expect(formatAmountWhole(150000, "fr", "EUR")).toBe("1\u202f500\u00a0€");
    expect(formatAmountWhole(50, "en", "EUR")).toBe("€1");
    expect(formatAmountWhole(49, "en", "EUR")).toBe("€0");
    expect(formatAmountWhole(100, "en", "JPY")).toBe("¥100");
    expect(formatAmountWhole(-123456, "en", "EUR")).toBe("−€1,235");
    expect(formatAmountWhole(999999999999, "en", "EUR")).toBe("€10,000,000,000");
  });
});
