import { describe, expect, test } from "bun:test";
import { dayTag, groupByDay, lateDays, shownDayTotal } from "./operation-groups";

const row = (id: string, date: string, amount: number, cleared = false, accountId = "a") => ({ id, date, amount, cleared, accountId });

describe("days", () => {

  test("relative tag of a day header", () => {
    expect(dayTag("2026-12-01", "2026-12-01")).toBe("today");
    expect(dayTag("2026-11-30", "2026-12-01")).toBe("yesterday");
    expect(dayTag("2026-12-02", "2026-12-01")).toBe("tomorrow");
    expect(dayTag("2026-12-09", "2026-12-01")).toBe("upcoming");
    expect(dayTag("2026-11-20", "2026-12-01")).toBeNull();
  });

  test("an operation not cleared before today is late by that many days", () => {
    expect(lateDays(row("1", "2026-11-28", -5), "2026-12-01")).toBe(3);
    expect(lateDays(row("1", "2026-11-28", -5, true), "2026-12-01")).toBe(0);
    expect(lateDays(row("1", "2026-12-01", -5), "2026-12-01")).toBe(0);
    expect(lateDays(row("1", "2026-12-04", -5), "2026-12-01")).toBe(0);
    expect(lateDays(row("1", "2025-12-01", -5), "2026-12-01")).toBe(365);
  });
});

describe("grouping by day", () => {
  test("keeps the order of the rows, one group per run of the same day, with its total", () => {
    const groups = groupByDay([row("1", "2026-12-02", -100), row("2", "2026-12-02", 250), row("3", "2026-12-01", -40)], {
      "2026-12-02": 150,
      "2026-12-01": -40,
    });
    expect(groups.map((g) => [g.date, g.rows.map((r) => r.id), g.total])).toEqual([
      ["2026-12-02", ["1", "2"], 150],
      ["2026-12-01", ["3"], -40],
    ]);
  });

  test("the total is the one of the server: a day cut by the page break counts the rows of the other page", () => {
    const groups = groupByDay([row("1", "2026-12-02", -100)], { "2026-12-02": -900 });
    expect(groups[0].total).toBe(-900);
  });

  test("a day without a total of the server (mixed accounts) has none", () => {
    expect(groupByDay([row("1", "2026-12-02", -100)], { "2026-12-02": null })[0].total).toBeNull();
    expect(groupByDay([row("1", "2026-12-02", -100)], {})[0].total).toBeNull();
  });

  test("a day cut into two runs (ascending then not) stays two groups", () => {
    expect(groupByDay([row("1", "2026-12-02", 1), row("2", "2026-12-01", 1), row("3", "2026-12-02", 1)], {})).toHaveLength(3);
  });

  test("no rows, no groups", () => {
    expect(groupByDay([], {})).toEqual([]);
  });
});

describe("the total a day header shows", () => {
  test("none when the single row of the day already says it, a Budget line included", () => {
    expect(shownDayTotal(-500, [-500])).toBeNull();
    expect(shownDayTotal(0, [0])).toBeNull();
  });

  test("kept when the single row is not the whole day: a day cut by a page break", () => {
    expect(shownDayTotal(-900, [-100])).toBe(-900);
  });

  test("kept with two rows or more, even when it equals one of them", () => {
    expect(shownDayTotal(-500, [-500, 0])).toBe(-500);
    expect(shownDayTotal(150, [-100, 250])).toBe(150);
  });

  test("a day without a total stays without", () => {
    expect(shownDayTotal(null, [-500])).toBeNull();
  });
});
