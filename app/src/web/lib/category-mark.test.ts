import { describe, expect, test } from "bun:test";
import { markOfRow, markText } from "./category-mark";

const row = (change = {}) => ({ categoryId: "c", subcategoryId: "s", categoryName: "Santé", categorySwatch: "blue", subcategoryName: "Pharmacie", ...change });

describe("the mark of a row", () => {
  test("a category and a subcategory", () => {
    const mark = markOfRow(row())!;
    expect(mark).toEqual({ swatch: "blue", category: "Santé", subcategory: "Pharmacie" });
    expect(markText(mark)).toBe("Santé › Pharmacie");
  });

  test("a category alone", () => {
    const mark = markOfRow(row({ subcategoryId: null, subcategoryName: null }))!;
    expect(markText(mark)).toBe("Santé");
  });

  test("no category: no mark, nothing is drawn", () => {
    expect(markOfRow(row({ categoryId: null, subcategoryId: null, categoryName: null, categorySwatch: null, subcategoryName: null }))).toBeNull();
  });
});
