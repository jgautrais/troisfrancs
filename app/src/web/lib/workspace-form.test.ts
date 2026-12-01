import { expect, test } from "bun:test";
import type { WorkspaceSummary } from "./api";
import { confirmationMatches, firstUnusedSwatch, limitReached, validateName, workspaceErrorKey } from "./workspace-form";

const w = (id: string, name: string, color = "blue"): WorkspaceSummary => ({ id, name, color });

test("an empty or blank name is refused", () => {
  expect(validateName("", [])).toBe("workspace_error_empty");
  expect(validateName("   ", [])).toBe("workspace_error_empty");
});

test("40 characters pass, 41 do not (after trimming)", () => {
  expect(validateName("a".repeat(40), [])).toBeNull();
  expect(validateName(` ${"a".repeat(40)} `, [])).toBeNull();
  expect(validateName("a".repeat(41), [])).toBe("workspace_error_too_long");
});

test("a duplicate is refused whatever the case, except for the workspace being renamed", () => {
  const list = [w("1", "Association"), w("2", "Personnel")];
  expect(validateName("association", list)).toBe("workspace_error_taken");
  expect(validateName("PERSONNEL ", list, "1")).toBe("workspace_error_taken");
  expect(validateName("ASSOCIATION", list, "1")).toBeNull();
  expect(validateName("Autre", list)).toBeNull();
});

test("the limit is 20 workspaces", () => {
  const many = Array.from({ length: 20 }, (_, i) => w(String(i), `W${i}`));
  expect(limitReached(many)).toBe(true);
  expect(limitReached(many.slice(1))).toBe(false);
});

test("the default swatch is the first unused one, else the first", () => {
  expect(firstUnusedSwatch([])).toBe("blue");
  expect(firstUnusedSwatch([w("1", "A", "blue"), w("2", "B", "ochre")])).toBe("teal");
  const all = ["blue", "teal", "ochre", "plum", "violet", "olive", "brick", "slate"].map((c) => w(c, c, c));
  expect(firstUnusedSwatch(all)).toBe("blue");
});

test("the confirmation must match the name, spaces around and case ignored", () => {
  expect(confirmationMatches("Association", "Association")).toBe(true);
  expect(confirmationMatches(" Association ", "Association")).toBe(true);
  expect(confirmationMatches("association", "Association")).toBe(true);
  expect(confirmationMatches("assoc", "Association")).toBe(false);
  expect(confirmationMatches("", "Association")).toBe(false);
});

test("server error codes map to messages", () => {
  expect(workspaceErrorKey("name_taken")).toBe("workspace_error_taken");
  expect(workspaceErrorKey("limit_reached")).toBe("workspace_error_limit");
  expect(workspaceErrorKey("last_workspace")).toBe("workspace_error_last");
  expect(workspaceErrorKey("nope")).toBe("error_generic");
});
