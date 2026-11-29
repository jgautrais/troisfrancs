import { expect, test } from "bun:test";
import en from "../../../messages/en.json";
import fr from "../../../messages/fr.json";

const keys = (catalog: Record<string, unknown>) =>
  Object.keys(catalog).filter((k) => !k.startsWith("$")).sort();

test("fr and en catalogs have exactly the same keys", () => {
  expect(keys(fr)).toEqual(keys(en));
});

test("no message is empty", () => {
  for (const catalog of [en, fr]) {
    for (const k of keys(catalog)) {
      expect(String((catalog as Record<string, unknown>)[k]).trim()).not.toBe("");
    }
  }
});

test("the eight swatch labels exist in fr and en", () => {
  const swatches = ["blue", "teal", "ochre", "plum", "violet", "olive", "brick", "slate"];
  for (const catalog of [en, fr] as Record<string, unknown>[]) {
    for (const s of swatches) {
      expect(String(catalog[`swatch_${s}`] ?? "").trim()).not.toBe("");
    }
  }
  expect(fr.swatch_blue).toBe("Bleu");
  expect(en.swatch_blue).toBe("Blue");
});
