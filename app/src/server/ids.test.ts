import { expect, test } from "bun:test";
import { generateId, ID_LENGTH } from "./ids";

test("an id has 12 base62 characters", () => {
  expect(ID_LENGTH).toBe(12);
  for (let i = 0; i < 200; i++) expect(generateId()).toMatch(/^[0-9A-Za-z]{12}$/);
});

test("ids do not collide on a large sample", () => {
  const ids = new Set(Array.from({ length: 50_000 }, generateId));
  expect(ids.size).toBe(50_000);
});

test("every character of the alphabet shows up", () => {
  const seen = new Set(Array.from({ length: 5_000 }, generateId).join(""));
  expect(seen.size).toBe(62);
});
