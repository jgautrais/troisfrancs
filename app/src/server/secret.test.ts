import { expect, test } from "bun:test";
import { resolveSecret } from "./secret";

const good = "a-random-secret-of-at-least-32-characters";

test("a configured secret is used as is", () => {
  expect(resolveSecret({ BETTER_AUTH_SECRET: good })).toBe(good);
  expect(resolveSecret({ BETTER_AUTH_SECRET: good, NODE_ENV: "production" })).toBe(good);
});

test("a missing or short secret is refused unless NODE_ENV is development or test", () => {
  expect(() => resolveSecret({})).toThrow(/BETTER_AUTH_SECRET/);
  expect(() => resolveSecret({ NODE_ENV: "production" })).toThrow(/BETTER_AUTH_SECRET/);
  expect(() => resolveSecret({ NODE_ENV: "staging" })).toThrow(/BETTER_AUTH_SECRET/);
  expect(() => resolveSecret({ BETTER_AUTH_SECRET: "short" })).toThrow(/BETTER_AUTH_SECRET/);
  expect(resolveSecret({ NODE_ENV: "development" }).length).toBeGreaterThanOrEqual(32);
  expect(resolveSecret({ NODE_ENV: "test" }).length).toBeGreaterThanOrEqual(32);
});
