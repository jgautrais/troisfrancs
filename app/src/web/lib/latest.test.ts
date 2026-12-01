import { expect, test } from "bun:test";
import { latestOnly } from "./latest";

test("only the most recent request may apply its result", () => {
  const next = latestOnly();
  const first = next();
  const second = next();
  expect(first()).toBe(false);
  expect(second()).toBe(true);
  const third = next();
  expect(second()).toBe(false);
  expect(third()).toBe(true);
});
