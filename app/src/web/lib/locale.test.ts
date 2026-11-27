import { expect, test } from "bun:test";
import { pickLocale } from "./locale";

test("a French browser gets French", () => {
  expect(pickLocale(["fr-FR", "fr", "en"])).toBe("fr");
});

test("English and unsupported languages get English", () => {
  expect(pickLocale(["en-GB"])).toBe("en");
  expect(pickLocale(["de-DE", "ja"])).toBe("en");
  expect(pickLocale([])).toBe("en");
});

test("the first supported language in the preference order wins", () => {
  expect(pickLocale(["de", "fr-CA", "en"])).toBe("fr");
  expect(pickLocale(["en-US", "fr"])).toBe("en");
});
