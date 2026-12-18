import { describe, expect, test } from "bun:test";
import { indexOfValue, moveActive, typeaheadMatch } from "./select-menu";

describe("moveActive", () => {
  test("arrows wrap round the list", () => {
    expect(moveActive(3, 2, "ArrowDown")).toBe(0);
    expect(moveActive(3, 0, "ArrowUp")).toBe(2);
    expect(moveActive(3, 1, "ArrowDown")).toBe(2);
  });
  test("Home and End go to the ends, an empty list stays at 0", () => {
    expect(moveActive(5, 3, "Home")).toBe(0);
    expect(moveActive(5, 1, "End")).toBe(4);
    expect(moveActive(0, 0, "ArrowDown")).toBe(0);
  });
});

describe("typeaheadMatch", () => {
  const labels = ["Tous", "Transactions", "Virements"];
  test("a letter goes to the next row starting with it and cycles", () => {
    expect(typeaheadMatch(labels, 0, "t")).toBe(1);
    expect(typeaheadMatch(labels, 1, "t")).toBe(0);
    expect(typeaheadMatch(labels, 0, "tt")).toBe(1);
  });
  test("several letters look for a prefix from the highlighted row", () => {
    expect(typeaheadMatch(labels, 0, "tra")).toBe(1);
    expect(typeaheadMatch(labels, 0, "vi")).toBe(2);
  });
  test("ignores case and accents; no match gives -1", () => {
    expect(typeaheadMatch(["Février", "Mars"], 1, "FE")).toBe(0);
    expect(typeaheadMatch(labels, 0, "z")).toBe(-1);
    expect(typeaheadMatch(labels, 0, "")).toBe(-1);
  });
});

describe("indexOfValue", () => {
  const options = [{ value: "", label: "All" }, { value: "EUR", label: "EUR" }];
  test("finds the value, falls back to the first row", () => {
    expect(indexOfValue(options, "EUR")).toBe(1);
    expect(indexOfValue(options, "XXX")).toBe(0);
  });
});
