import { describe, expect, test } from "bun:test";
import { MAX_MINOR } from "../../shared/money";
import {
  applyInput,
  backspace,
  clearEntry,
  emptyEntry,
  entryFromMinor,
  entryFromFieldText,
  entryText,
  entryToMinor,
  pasteText,
  pushDigit,
  setSign,
  toggleSign,
  type Entry,
} from "./amount-entry";

const type = (digits: string, from: Entry = entryFromMinor(0)): Entry =>
  [...digits].reduce((e, d) => pushDigit(e, Number(d)).entry, from);

describe("conversion with minor units", () => {
  test("null is an empty field, numbers keep their sign", () => {
    expect(entryToMinor(emptyEntry())).toBeNull();
    expect(entryToMinor(entryFromMinor(null))).toBeNull();
    expect(entryToMinor(entryFromMinor(-123456))).toBe(-123456);
    expect(entryToMinor(entryFromMinor(123456))).toBe(123456);
    expect(entryToMinor(entryFromMinor(0))).toBe(0);
  });
  test("negative zero gives 0", () => {
    expect(entryToMinor(setSign(entryFromMinor(0), true))).toBe(0);
    expect(Object.is(entryToMinor(setSign(entryFromMinor(0), true)), -0)).toBe(false);
  });
});

describe("cash register typing", () => {
  test("digits enter from the right: 123456 is 1 234,56", () => {
    const e = type("123456");
    expect(entryToMinor(e)).toBe(123456);
    expect(entryText(e, "fr", "EUR")).toBe("1\u202f234,56");
    expect(entryText(e, "en", "EUR")).toBe("1,234.56");
  });
  test("the first digit fills an empty field", () => {
    expect(entryToMinor(type("7", emptyEntry()))).toBe(7);
    expect(entryText(emptyEntry(), "fr", "EUR")).toBe("");
  });
  test("small values are padded: 5 is 0,05", () => {
    expect(entryText(type("5"), "fr", "EUR")).toBe("0,05");
  });
  test("JPY has no decimals, KWD has three, without converting the integer", () => {
    const e = type("1234");
    expect(entryText(e, "fr", "JPY")).toBe("1\u202f234");
    expect(entryText(e, "en", "KWD")).toBe("1.234");
    expect(entryText(e, "en", "EUR")).toBe("12.34");
    expect(entryToMinor(e)).toBe(1234);
  });
  test("a digit past the bound is refused and leaves the amount as it was", () => {
    const at = entryFromMinor(MAX_MINOR / 10);
    expect(pushDigit(at, 0)).toEqual({ entry: entryFromMinor(MAX_MINOR), error: null });
    const full = entryFromMinor(MAX_MINOR);
    expect(pushDigit(full, 1)).toEqual({ entry: full, error: "out-of-range" });
    expect(pushDigit(entryFromMinor(MAX_MINOR - 1), 9).error).toBe("out-of-range");
  });
});

describe("correction", () => {
  test("backspace removes the last digit, down to zero", () => {
    let e = type("123");
    e = backspace(e);
    expect(entryToMinor(e)).toBe(12);
    e = backspace(backspace(e));
    expect(entryToMinor(e)).toBe(0);
    expect(entryToMinor(backspace(e))).toBe(0);
  });
  test("backspace on an empty field stays empty", () => {
    expect(entryToMinor(backspace(emptyEntry()))).toBeNull();
  });
  test("the sign is kept while the digits are corrected", () => {
    let e = toggleSign(type("1234"));
    expect(entryToMinor(e)).toBe(-1234);
    e = type("5", backspace(e));
    expect(entryToMinor(e)).toBe(-1235);
    e = toggleSign(e);
    expect(entryToMinor(e)).toBe(1235);
  });
  test("the sign chosen before the digits applies to them", () => {
    expect(entryToMinor(type("42", toggleSign(emptyEntry())))).toBe(-42);
    expect(entryToMinor(type("42", toggleSign(entryFromMinor(0))))).toBe(-42);
  });
  test("clearing resets to zero and positive", () => {
    expect(clearEntry()).toEqual({ magnitude: 0, negative: false });
  });
});

describe("paste", () => {
  test("both separators, spaces ignored, sign allowed", () => {
    for (const text of ["1234,56", "1234.56", " 1 234,56 ", "1 234.56"]) {
      expect(pasteText(entryFromMinor(0), text, "fr", "EUR")).toEqual({ entry: entryFromMinor(123456), error: null });
    }
    expect(pasteText(entryFromMinor(5), "-12,5", "fr", "EUR").entry).toEqual(entryFromMinor(-1250));
    expect(entryToMinor(pasteText(entryFromMinor(5), "−0", "fr", "EUR").entry)).toBe(0);
  });
  test("errors leave the amount as it was", () => {
    const before = entryFromMinor(99);
    expect(pasteText(before, "1,234", "fr", "EUR")).toEqual({ entry: before, error: "too-many-decimals" });
    expect(pasteText(before, "1,5", "fr", "JPY")).toEqual({ entry: before, error: "too-many-decimals" });
    expect(pasteText(before, "abc", "fr", "EUR")).toEqual({ entry: before, error: "invalid" });
    expect(pasteText(before, "10000000000000", "fr", "EUR")).toEqual({ entry: before, error: "out-of-range" });
    expect(pasteText(before, "", "fr", "EUR")).toEqual({ entry: before, error: "invalid" });
  });
});

describe("browser input events", () => {
  const ctx = { locale: "fr", currency: "EUR" };
  test("typed characters: digits append, - toggles, + makes positive, others are ignored", () => {
    const step = applyInput(entryFromMinor(0), { inputType: "insertText", data: "7" }, ctx);
    expect(entryToMinor(step.entry)).toBe(7);
    const neg = applyInput(step.entry, { inputType: "insertText", data: "-" }, ctx);
    expect(entryToMinor(neg.entry)).toBe(-7);
    expect(entryToMinor(applyInput(neg.entry, { inputType: "insertText", data: "−" }, ctx).entry)).toBe(7);
    expect(entryToMinor(applyInput(neg.entry, { inputType: "insertText", data: "+" }, ctx).entry)).toBe(7);
    expect(applyInput(step.entry, { inputType: "insertText", data: "a" }, ctx)).toEqual({ entry: step.entry, error: null });
    expect(entryToMinor(applyInput(step.entry, { inputType: "insertText", data: "89" }, ctx).entry)).toBe(789);
  });
  test("a digit never replaces what was typed (selection is irrelevant)", () => {
    let e = entryFromMinor(0);
    for (const d of "1234") e = applyInput(e, { inputType: "insertText", data: d }, ctx).entry;
    expect(entryToMinor(e)).toBe(1234);
  });
  test("deleting removes the last digit", () => {
    const e = entryFromMinor(1234);
    expect(entryToMinor(applyInput(e, { inputType: "deleteContentBackward", data: null }, ctx).entry)).toBe(123);
    expect(entryToMinor(applyInput(e, { inputType: "deleteContentForward", data: null }, ctx).entry)).toBe(123);
  });
  test("cutting resets to zero", () => {
    expect(entryToMinor(applyInput(entryFromMinor(1234), { inputType: "deleteByCut", data: null }, ctx).entry)).toBe(0);
  });
  test("paste is read as a whole amount", () => {
    expect(entryToMinor(applyInput(entryFromMinor(1), { inputType: "insertFromPaste", data: "12,34" }, ctx).entry)).toBe(1234);
    expect(applyInput(entryFromMinor(1), { inputType: "insertFromPaste", data: "12,345" }, ctx).error).toBe("too-many-decimals");
  });
  test("an error from a refused digit is reported", () => {
    expect(applyInput(entryFromMinor(MAX_MINOR), { inputType: "insertText", data: "1" }, ctx).error).toBe("out-of-range");
  });
  test("anything else changes nothing", () => {
    const e = entryFromMinor(5);
    expect(applyInput(e, { inputType: "historyUndo", data: null }, ctx)).toEqual({ entry: e, error: null });
  });
});

describe("fallback when a keyboard cannot be intercepted", () => {
  test("takes the digits of the field text, in order, and keeps the sign", () => {
    expect(entryToMinor(entryFromFieldText(toggleSign(entryFromMinor(0)), "1 234,567").entry)).toBe(-1234567);
    expect(entryToMinor(entryFromFieldText(entryFromMinor(5), "").entry)).toBe(0);
  });
  test("a text past the bound is refused", () => {
    const before = entryFromMinor(5);
    expect(entryFromFieldText(before, "9".repeat(14))).toEqual({ entry: before, error: "out-of-range" });
  });
});
