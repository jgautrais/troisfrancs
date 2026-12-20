import { describe, expect, test } from "bun:test";
import { SELECTION_KEYS, parseSelectionParam, resolveSelection, selectionAfterDelete, selectionSearchParam } from "./master-detail";

const items = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("selection in the address", () => {
  test("each page has its own parameter", () => {
    expect(SELECTION_KEYS).toEqual({ categories: "c", accounts: "a", payees: "p" });
  });
  test("reads and writes the parameter of the page", () => {
    expect(parseSelectionParam("?a=abc", "a")).toBe("abc");
    expect(parseSelectionParam("?p=x&a=y", "p")).toBe("x");
    expect(parseSelectionParam("?a=abc", "p")).toBeNull();
    expect(parseSelectionParam("", "a")).toBeNull();
    expect(parseSelectionParam("?a=", "a")).toBeNull();
    expect(selectionSearchParam("a", "a b")).toBe("?a=a%20b");
    expect(selectionSearchParam("p", null)).toBe("");
  });
});

describe("resolveSelection", () => {
  test("the address wins when it names an item", () => {
    expect(resolveSelection(items, "b", false)).toBe("b");
    expect(resolveSelection(items, "b", true)).toBe("b");
  });
  test("a wide screen starts on the first item", () => {
    expect(resolveSelection(items, null, false)).toBe("a");
  });
  test("a phone starts on the list", () => {
    expect(resolveSelection(items, null, true)).toBeNull();
  });
  test("a stale id is ignored", () => {
    expect(resolveSelection(items, "gone", false)).toBe("a");
    expect(resolveSelection(items, "gone", true)).toBeNull();
  });
  test("an empty list selects nothing", () => {
    expect(resolveSelection([], null, false)).toBeNull();
    expect(resolveSelection([], "x", false)).toBeNull();
  });
});

describe("selectionAfterDelete", () => {
  test("the next item, else the previous one, else none", () => {
    expect(selectionAfterDelete(items, "a")).toBe("b");
    expect(selectionAfterDelete(items, "b")).toBe("c");
    expect(selectionAfterDelete(items, "c")).toBe("b");
    expect(selectionAfterDelete([{ id: "a" }], "a")).toBeNull();
  });
});
