import { expect, test } from "bun:test";
import { nextIndex, sortWorkspaces, swatchColor } from "./workspace-menu";

test("workspaces are sorted alphabetically, case ignored, without mutating the input", () => {
  const input = [
    { id: "1", name: "personnel", color: "blue" },
    { id: "2", name: "Association", color: "ochre" },
    { id: "3", name: "Zèbre", color: "teal" },
    { id: "4", name: "bureau", color: "plum" },
  ];
  expect(sortWorkspaces(input).map((w) => w.name)).toEqual(["Association", "bureau", "personnel", "Zèbre"]);
  expect(input[0].name).toBe("personnel");
});

test("a swatch key maps to its design token", () => {
  expect(swatchColor("ochre")).toBe("var(--swatch-ochre)");
});

test("arrow keys move through the entries and wrap", () => {
  expect(nextIndex(-1, "ArrowDown", 3)).toBe(0);
  expect(nextIndex(2, "ArrowDown", 3)).toBe(0);
  expect(nextIndex(-1, "ArrowUp", 3)).toBe(2);
  expect(nextIndex(0, "ArrowUp", 3)).toBe(2);
  expect(nextIndex(2, "ArrowUp", 3)).toBe(1);
  expect(nextIndex(1, "Home", 3)).toBe(0);
  expect(nextIndex(0, "End", 3)).toBe(2);
  expect(nextIndex(1, "a", 3)).toBe(1);
  expect(nextIndex(0, "ArrowDown", 0)).toBe(-1);
});
