import { describe, expect, test } from "bun:test";
import { amountView } from "./amount";

describe("amount display model", () => {
  test("fr and en text", () => {
    expect(amountView(123456, "EUR", "fr").text).toBe("1\u202f234,56\u00a0€");
    expect(amountView(123456, "EUR", "en").text).toBe("€1,234.56");
  });
  test("negative uses U+2212 and the tone follows the sign", () => {
    const v = amountView(-123456, "EUR", "fr");
    expect(v.text.startsWith("−")).toBe(true);
    expect(v.text.charCodeAt(0)).toBe(0x2212);
    expect(v.tone).toBe("neg");
    expect(amountView(1, "EUR", "fr").tone).toBe("pos");
    expect(amountView(0, "EUR", "fr").tone).toBe("zero");
  });
  test("zero has no sign", () => {
    expect(amountView(0, "EUR", "en").text).toBe("€0.00");
  });
  test("screen reader label", () => {
    expect(amountView(-123456, "EUR", "fr").spoken).toBe("moins 1\u202f234,56 euros");
    expect(amountView(-123456, "EUR", "en").spoken).toBe("minus 1,234.56 euros");
    expect(amountView(123456, "EUR", "fr").spoken).toBe("1\u202f234,56 euros");
  });
  test("a neutral amount (a transfer shown once) has no sign and its own tone, whatever the sign it is given", () => {
    for (const minor of [-5000, 5000]) {
      const v = amountView(minor, "EUR", "fr", { neutral: true });
      expect(v).toEqual({ text: "50,00\u00a0€", spoken: "50,00 euros", tone: "neutral" });
    }
  });
  test("JPY has no decimals", () => {
    expect(amountView(1234, "JPY", "fr").text).toBe("1\u202f234\u00a0JPY");
  });
});
