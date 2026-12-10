import { describe, expect, test } from "bun:test";
import { confirmationAmount, confirmationAmountValid, confirmationBody, needsAmountConfirmation } from "./estimated-pointing";

describe("pointing an estimated item", () => {
  test("only an estimated item being pointed asks for the amount", () => {
    expect(needsAmountConfirmation({ estimated: true }, true)).toBe(true);
    expect(needsAmountConfirmation({ estimated: true }, false)).toBe(false);
    expect(needsAmountConfirmation({ estimated: false }, true)).toBe(false);
    expect(needsAmountConfirmation({}, true)).toBe(false);
  });

  test("an operation keeps its sign, a transfer is shown absolute", () => {
    expect(confirmationAmount(-6200, false)).toBe(-6200);
    expect(confirmationAmount(-6200, true)).toBe(6200);
    expect(confirmationAmount(6200, true)).toBe(6200);
  });

  test("an unchanged amount sends the pointing alone, a corrected one sends the new amount", () => {
    expect(confirmationBody(-6200, -6200)).toEqual({ cleared: true });
    expect(confirmationBody(-6200, -5890)).toEqual({ cleared: true, amount: -5890 });
  });

  test("an empty or zero amount is refused", () => {
    expect(confirmationAmountValid(null)).toBe(false);
    expect(confirmationAmountValid(0)).toBe(false);
    expect(confirmationAmountValid(-1)).toBe(true);
  });
});
