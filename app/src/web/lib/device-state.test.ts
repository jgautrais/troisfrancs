import { describe, expect, test } from "bun:test";
import { readFlag, SIDE_MENU_FOLDED, writeFlag } from "./device-state";

function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}
const broken = () => {
  throw new Error("storage refused");
};

describe("a choice kept on the device", () => {
  test("is off until written", () => {
    expect(readFlag(SIDE_MENU_FOLDED, () => memory())).toBe(false);
  });

  test("is read back as written", () => {
    const store = memory();
    writeFlag(SIDE_MENU_FOLDED, true, () => store);
    expect(readFlag(SIDE_MENU_FOLDED, () => store)).toBe(true);
    writeFlag(SIDE_MENU_FOLDED, false, () => store);
    expect(readFlag(SIDE_MENU_FOLDED, () => store)).toBe(false);
  });

  test("falls back to the default on an unreadable value", () => {
    const store = memory({ [SIDE_MENU_FOLDED]: "banana" });
    expect(readFlag(SIDE_MENU_FOLDED, () => store)).toBe(false);
    expect(readFlag(SIDE_MENU_FOLDED, () => store, true)).toBe(true);
  });

  test("never throws when the storage is refused", () => {
    expect(readFlag(SIDE_MENU_FOLDED, broken)).toBe(false);
    expect(() => writeFlag(SIDE_MENU_FOLDED, true, broken)).not.toThrow();
  });
});
