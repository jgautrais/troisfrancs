import { describe, expect, test } from "bun:test";
import {
  CATEGORIES_MAX,
  SUBCATEGORIES_MAX,
  categoryDeleted,
  categoryErrorKey,
  categorySaved,
  deleteBody,
  nextSwatch,
  parseSelection,
  selectionAfterDelete,
  selectionSearch,
  subcategoryDeleted,
  subcategorySaved,
  validateCategoryName,
  type CategoryNode,
  type CategoryTree,
} from "./category-manage";

const sub = (id: string, categoryId: string, name: string, operationCount = 0) => ({ id, categoryId, name, operationCount });
const cat = (id: string, name: string, swatch = "blue", operationCount = 0, subcategories: ReturnType<typeof sub>[] = []): CategoryNode => ({
  id,
  name,
  swatch,
  operationCount,
  subcategories,
});
const tree = (categories: CategoryNode[], uncategorizedCount = 0): CategoryTree => ({ categories, uncategorizedCount });

describe("name validation", () => {
  const siblings = [{ id: "1", name: "Santé" }];
  test("empty and blank are refused", () => {
    expect(validateCategoryName("", siblings)).toBe("category_error_empty");
    expect(validateCategoryName("   ", siblings)).toBe("category_error_empty");
  });
  test("50 characters pass, 51 do not (trimmed first)", () => {
    expect(validateCategoryName("a".repeat(50), [])).toBeNull();
    expect(validateCategoryName(` ${"a".repeat(50)} `, [])).toBeNull();
    expect(validateCategoryName("a".repeat(51), [])).toBe("category_error_too_long");
  });
  test("a duplicate is refused without case nor accents, except for the item itself", () => {
    expect(validateCategoryName("sante", siblings)).toBe("category_error_taken");
    expect(validateCategoryName(" SANTÉ ", siblings)).toBe("category_error_taken");
    expect(validateCategoryName("sante", siblings, "1")).toBeNull();
    expect(validateCategoryName("Loisirs", siblings)).toBeNull();
  });
  test("names are compared as the database does: ø is o, ß is ss, inner spaces collapse", () => {
    const others = [{ id: "1", name: "Bjørn" }, { id: "2", name: "Straße" }, { id: "3", name: "Café du coin" }];
    expect(validateCategoryName("Bjorn", others)).toBe("category_error_taken");
    expect(validateCategoryName("STRASSE", others)).toBe("category_error_taken");
    expect(validateCategoryName("cafe   du  coin", others)).toBe("category_error_taken");
    expect(validateCategoryName("Björk", others)).toBeNull();
  });
  test("a sibling stored with extra spaces or decomposed accents is compared cleaned", () => {
    expect(validateCategoryName("Café du coin", [{ id: "1", name: "Cafe\u0301   du coin" }])).toBe("category_error_taken");
  });
  test("the length is that of the cleaned name", () => {
    expect(validateCategoryName(`a${" ".repeat(60)}b`, [])).toBeNull();
  });
});

describe("next free swatch", () => {
  test("the first of the palette not used yet", () => {
    expect(nextSwatch([])).toBe("blue");
    expect(nextSwatch([cat("1", "A", "blue"), cat("2", "B", "ochre")])).toBe("teal");
  });
  test("when all are used, the least used, the first of the palette on a tie", () => {
    const all = ["blue", "teal", "ochre", "plum", "violet", "olive", "brick", "slate"].map((s, i) => cat(`${i}`, `C${i}`, s));
    expect(nextSwatch(all)).toBe("blue");
    expect(nextSwatch([...all, cat("x", "X", "blue"), cat("y", "Y", "teal")])).toBe("ochre");
  });
});

describe("list updates", () => {
  const base = tree([cat("a", "Courses", "blue", 3, [sub("s1", "a", "Marché", 2)]), cat("b", "Santé", "teal", 1)], 4);
  test("a created category lands in order", () => {
    const next = categorySaved(base, cat("c", "Auto", "blue"));
    expect(next.categories.map((c) => c.id)).toEqual(["c", "a", "b"]);
  });
  test("a recoloured category moves with its palette rank, keeping its counts", () => {
    const next = categorySaved(base, { ...cat("b", "Santé", "blue", 1) });
    expect(next.categories.map((c) => c.id)).toEqual(["a", "b"]);
    expect(categorySaved(base, cat("a", "Courses", "slate", 3)).categories.map((c) => c.id)).toEqual(["b", "a"]);
  });
  test("deleting a category frees its operations into the uncategorized count", () => {
    const next = categoryDeleted(base, "a");
    expect(next.categories.map((c) => c.id)).toEqual(["b"]);
    expect(next.uncategorizedCount).toBe(7);
  });
  test("subcategories stay sorted by name inside their category", () => {
    const next = subcategorySaved(base, sub("s2", "a", "Bio", 0));
    expect(next.categories[0].subcategories.map((s) => s.name)).toEqual(["Bio", "Marché"]);
    const renamed = subcategorySaved(next, sub("s2", "a", "Zèbre", 0));
    expect(renamed.categories[0].subcategories.map((s) => s.name)).toEqual(["Marché", "Zèbre"]);
  });
  test("deleting a subcategory keeps the operations in the category", () => {
    const next = subcategoryDeleted(base, "a", "s1");
    expect(next.categories[0].subcategories).toEqual([]);
    expect(next.categories[0].operationCount).toBe(3);
    expect(next.uncategorizedCount).toBe(4);
  });
  test("the input is not mutated", () => {
    categoryDeleted(base, "a");
    subcategoryDeleted(base, "a", "s1");
    expect(base.categories).toHaveLength(2);
    expect(base.categories[0].subcategories).toHaveLength(1);
  });
});

describe("selection", () => {
  const list = [cat("a", "A"), cat("b", "B"), cat("c", "C")];
  test("deleting moves to the next, else the previous, else nothing", () => {
    expect(selectionAfterDelete(list, "a")).toBe("b");
    expect(selectionAfterDelete(list, "b")).toBe("c");
    expect(selectionAfterDelete(list, "c")).toBe("b");
    expect(selectionAfterDelete([cat("a", "A")], "a")).toBeNull();
  });
  test("the address keeps ?c=", () => {
    expect(parseSelection("?c=abc")).toBe("abc");
    expect(parseSelection("")).toBeNull();
    expect(parseSelection("?c=")).toBeNull();
    expect(selectionSearch("a b")).toBe("?c=a%20b");
    expect(selectionSearch(null)).toBe("");
  });
});

describe("deletion text", () => {
  test("a category announces its operations, its subcategories, and that operations are kept", () => {
    expect(deleteBody("category", 0, 0)).toEqual([{ key: "category_delete_ops_none", params: {} }]);
    expect(deleteBody("category", 1, 1)).toEqual([
      { key: "category_delete_ops_one", params: {} },
      { key: "category_delete_subs_one", params: {} },
      { key: "category_delete_kept", params: {} },
    ]);
    expect(deleteBody("category", 3, 2)).toEqual([
      { key: "category_delete_ops_many", params: { count: 3 } },
      { key: "category_delete_subs_many", params: { count: 2 } },
      { key: "category_delete_kept", params: {} },
    ]);
    expect(deleteBody("category", 0, 2).map((p) => p.key)).toEqual(["category_delete_ops_none", "category_delete_subs_many"]);
  });
  test("a subcategory keeps its operations in the category", () => {
    expect(deleteBody("subcategory", 0, 0)).toEqual([{ key: "subcategory_delete_body_none", params: {} }]);
    expect(deleteBody("subcategory", 1, 0)[0].key).toBe("subcategory_delete_body_one");
    expect(deleteBody("subcategory", 3, 0)).toEqual([{ key: "subcategory_delete_body_many", params: { count: 3 } }]);
  });
});

describe("server errors", () => {
  test("map to a message key by level", () => {
    expect(categoryErrorKey("name_taken", "category")).toBe("category_error_taken");
    expect(categoryErrorKey("limit_reached", "category")).toBe("category_error_limit");
    expect(categoryErrorKey("limit_reached", "subcategory")).toBe("subcategory_error_limit");
    expect(categoryErrorKey("invalid_name", "category")).toBe("category_error_too_long");
    expect(categoryErrorKey("category_not_found", "subcategory")).toBe("category_error_gone");
    expect(categoryErrorKey("network", "category")).toBe("category_error_generic");
    expect(categoryErrorKey("", "category")).toBe("category_error_generic");
  });
  test("limits are the server's", () => {
    expect(CATEGORIES_MAX).toBe(200);
    expect(SUBCATEGORIES_MAX).toBe(100);
  });
});
