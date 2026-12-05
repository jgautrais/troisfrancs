import { expect, test } from "bun:test";
import { formatTable, median } from "./measure";

test("median of an odd, an even and a single list", () => {
  expect(median([5, 1, 3])).toBe(3);
  expect(median([4, 1, 3, 2])).toBe(2.5);
  expect(median([7])).toBe(7);
});

test("median of nothing is refused, and the input is left unsorted", () => {
  expect(() => median([])).toThrow();
  const xs = [3, 1, 2];
  median(xs);
  expect(xs).toEqual([3, 1, 2]);
});

test("the table lines up names and flags what is over the budget", () => {
  const out = formatTable(
    [
      { name: "page 1", median: 4.2, max: 9, budget: 100 },
      { name: "search", median: 140.55, max: 200, budget: 100 },
      { name: "all", median: 300, max: 310, budget: Number.POSITIVE_INFINITY },
    ],
    100,
  );
  const lines = out.split("\n");
  expect(lines[0]).toContain("median");
  expect(lines[2]).toContain("4.2");
  expect(lines[2]).not.toContain("OVER");
  expect(lines[3]).toContain("140.6");
  expect(lines[3]).toContain("OVER");
  // A figure without a budget is reported, never flagged.
  expect(lines[4]).toContain("not budgeted");
  expect(lines[4]).not.toContain("OVER");
});

test("a line measured again shows its first measure next to the second", () => {
  const out = formatTable(
    [
      { name: "steady", median: 4, max: 5, budget: 100 },
      { name: "noisy", median: 60, max: 80, budget: 100, first: { median: 130, max: 150 } },
    ],
    100,
  );
  const lines = out.split("\n");
  expect(lines[2]).not.toContain("again");
  expect(lines[3]).toContain("first: median 130.0 ms, max 150.0 ms");
  expect(lines[3]).not.toContain("OVER");
});
