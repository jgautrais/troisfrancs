import { describe, expect, test } from "bun:test";
import {
  accountMark,
  dayIndexAt,
  describeSeries,
  firstBelowZero,
  initialCursor,
  isFuture,
  LONG_PRESS_MS,
  moveCursor,
  pressCancelled,
  shownSeries,
  soloAccount,
  signRuns,
  splitPastFuture,
  tableRows,
  todayMarker,
  toggleAccount,
  type BalanceAccount,
} from "./balance-chart";

const run = (from: string, count: number): string[] => {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  for (let i = 0; i < count; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
};

const acc = (id: string, values: number[]): BalanceAccount => ({ id, name: id.toUpperCase(), swatch: "blue", values });

describe("shownSeries", () => {
  const a = acc("a", [100, 200, 300]);
  const b = acc("b", [10, -20, 30]);
  test("the total is the sum of the accounts shown", () => {
    expect(shownSeries([a, b], new Set()).total).toEqual([110, 180, 330]);
    expect(shownSeries([a, b], new Set(["b"])).total).toEqual([100, 200, 300]);
  });
  test("a hidden account leaves the shown list but keeps its rank", () => {
    const s = shownSeries([a, b], new Set(["a"]));
    expect(s.accounts.map((x) => x.account.id)).toEqual(["b"]);
    expect(s.accounts[0]!.rank).toBe(1);
  });
  test("a single account shown means no total line", () => {
    expect(shownSeries([a, b], new Set()).hasTotal).toBe(true);
    expect(shownSeries([a, b], new Set(["a"])).hasTotal).toBe(false);
    expect(shownSeries([a], new Set()).hasTotal).toBe(false);
  });
  test("no account gives an empty total", () => {
    expect(shownSeries([], new Set()).total).toEqual([]);
  });
});

describe("toggleAccount", () => {
  test("hides then shows", () => {
    const r = toggleAccount(new Set(), "a", ["a", "b"]);
    expect(r).toEqual({ hidden: new Set(["a"]), refused: false });
    expect(toggleAccount(r.hidden, "a", ["a", "b"])).toEqual({ hidden: new Set(), refused: false });
  });
  test("the last account shown cannot be hidden", () => {
    expect(toggleAccount(new Set(["a"]), "b", ["a", "b"])).toEqual({ hidden: new Set(["a"]), refused: true });
  });
  test("ids that left the list are forgotten", () => {
    expect(toggleAccount(new Set(["gone"]), "a", ["a", "b"]).hidden).toEqual(new Set(["a"]));
  });
});

describe("soloAccount", () => {
  const all = ["a", "b", "c"];
  test("leaves only that Account shown, even a hidden one", () => {
    expect(soloAccount(new Set(), "b", all)).toEqual(new Set(["a", "c"]));
    expect(soloAccount(new Set(["b"]), "b", all)).toEqual(new Set(["a", "c"]));
    expect(soloAccount(new Set(["a", "c"]), "a", all)).toEqual(new Set(["b", "c"]));
  });
  test("on the only one shown, every Account comes back", () => {
    expect(soloAccount(new Set(["a", "c"]), "b", all)).toEqual(new Set());
  });
  test("does nothing with a single Account or an unknown one", () => {
    const none = new Set<string>();
    expect(soloAccount(none, "a", ["a"])).toBe(none);
    expect(soloAccount(none, "z", all)).toBe(none);
  });
});

describe("accountMark", () => {
  test("circle, square, triangle, diamond by rank, then cycling", () => {
    expect([0, 1, 2, 3, 4, 5].map(accountMark)).toEqual(["circle", "square", "triangle", "diamond", "circle", "square"]);
  });
});

describe("past and future", () => {
  const days = run("2026-12-01", 10); // 12-01 .. 12-10
  test("today inside: solid up to today, faint from today", () => {
    expect(splitPastFuture(days, "2026-12-04")).toEqual({ solid: [0, 3], future: [3, 9] });
  });
  test("wholly past: no future part", () => {
    expect(splitPastFuture(days, "2026-12-10")).toEqual({ solid: [0, 9], future: null });
    expect(splitPastFuture(days, "2027-01-01")).toEqual({ solid: [0, 9], future: null });
  });
  test("wholly future: all future", () => {
    expect(splitPastFuture(days, "2026-11-30")).toEqual({ solid: null, future: [0, 9] });
  });
  test("today on the first day: solid is a single day, the faint line follows", () => {
    expect(splitPastFuture(days, "2026-12-01")).toEqual({ solid: [0, 0], future: [0, 9] });
  });
  test("isFuture is strict after today", () => {
    expect(isFuture("2026-12-04", "2026-12-04")).toBe(false);
    expect(isFuture("2026-12-05", "2026-12-04")).toBe(true);
  });
  test("marker only when today is strictly inside", () => {
    expect(todayMarker(days, "2026-12-04")).toBe(3);
    expect(todayMarker(days, "2026-12-01")).toBeNull();
    expect(todayMarker(days, "2026-12-10")).toBeNull();
    expect(todayMarker(days, "2026-11-01")).toBeNull();
    expect(todayMarker(days, "2027-01-01")).toBeNull();
  });
});

describe("cursor", () => {
  const days = run("2026-01-01", 120); // to 2026-04-30
  const at = (iso: string) => days.indexOf(iso);
  test("starts on today, else the nearest day", () => {
    expect(initialCursor(days, "2026-02-10")).toBe(at("2026-02-10"));
    expect(initialCursor(days, "2025-01-01")).toBe(0);
    expect(initialCursor(days, "2027-01-01")).toBe(119);
  });
  test("arrows move one day and stop at the ends", () => {
    expect(moveCursor(5, "ArrowRight", days)).toEqual({ index: 6 });
    expect(moveCursor(5, "ArrowLeft", days)).toEqual({ index: 4 });
    expect(moveCursor(0, "ArrowLeft", days)).toEqual({ index: 0 });
    expect(moveCursor(119, "ArrowRight", days)).toEqual({ index: 119 });
  });
  test("PageDown / PageUp move one month, clamped to the month length", () => {
    expect(moveCursor(at("2026-01-31"), "PageDown", days)).toEqual({ index: at("2026-02-28") });
    expect(moveCursor(at("2026-02-15"), "PageDown", days)).toEqual({ index: at("2026-03-15") });
    expect(moveCursor(at("2026-03-31"), "PageUp", days)).toEqual({ index: at("2026-02-28") });
    expect(moveCursor(at("2026-01-10"), "PageUp", days)).toEqual({ index: 0 });
    expect(moveCursor(at("2026-04-20"), "PageDown", days)).toEqual({ index: 119 });
  });
  test("Home, End, Escape; other keys are not handled", () => {
    expect(moveCursor(7, "Home", days)).toEqual({ index: 0 });
    expect(moveCursor(7, "End", days)).toEqual({ index: 119 });
    expect(moveCursor(7, "Escape", days)).toEqual({ index: null });
    expect(moveCursor(7, "Tab", days)).toBeNull();
  });
  test("a pointer position gives the nearest day", () => {
    expect(dayIndexAt(0, 0, 100, 11)).toBe(0);
    expect(dayIndexAt(54, 0, 100, 11)).toBe(5);
    expect(dayIndexAt(-30, 0, 100, 11)).toBe(0);
    expect(dayIndexAt(400, 0, 100, 11)).toBe(10);
    expect(dayIndexAt(10, 0, 100, 1)).toBe(0);
  });
});

describe("describeSeries", () => {
  test("start, end, minimum and maximum with their day", () => {
    const days = run("2026-12-01", 4);
    expect(describeSeries([5, -2, 9, 1], days)).toEqual({
      first: { value: 5, day: "2026-12-01" },
      last: { value: 1, day: "2026-12-04" },
      min: { value: -2, day: "2026-12-02" },
      max: { value: 9, day: "2026-12-03" },
    });
    expect(describeSeries([], [])).toBeNull();
  });
});

describe("tableRows", () => {
  const days = run("2026-11-28", 8); // 11-28 .. 12-05
  const a = acc("a", [10, 20, 30, 40, 50, 60, 70, 80]);
  const b = acc("b", [1, 1, 1, -5, 1, 1, 1, 1]);
  const s = shownSeries([a, b], new Set());
  test("short view: one row per day, future flagged", () => {
    const rows = tableRows("short", days, s, "2026-12-01");
    expect(rows).toHaveLength(8);
    expect(rows[3]).toEqual({ kind: "day", day: "2026-12-01", future: false, total: 35, accounts: [40, -5] });
    expect(rows[4]!.future).toBe(true);
  });
  test("long view: one row per month, end balance, minimum and its day, future months flagged", () => {
    const rows = tableRows("long", days, s, "2026-12-01");
    expect(rows).toEqual([
      { kind: "month", month: "2026-11", future: false, end: 31, endAccounts: [30, 1], min: 11, minDay: 28 },
      { kind: "month", month: "2026-12", future: false, end: 81, endAccounts: [80, 1], min: 35, minDay: 1 },
    ]);
  });
  test("a month after the current one is future", () => {
    const rows = tableRows("long", days, s, "2026-11-30");
    expect(rows.map((r) => r.future)).toEqual([false, true]); // the current month holds both
    const later = tableRows("long", days, s, "2026-10-15");
    expect(later.map((r) => r.future)).toEqual([true, true]);
  });
  test("one account shown: no total column value", () => {
    const one = shownSeries([a, b], new Set(["b"]));
    expect(tableRows("short", days, one, "2026-12-01")[0]).toMatchObject({ total: null, accounts: [10] });
  });
});

describe("long press", () => {
  test("about 300 ms, cancelled by a move of more than 9 px", () => {
    expect(LONG_PRESS_MS).toBe(300);
    expect(pressCancelled(5, 5)).toBe(false);
    expect(pressCancelled(9, 0)).toBe(false);
    expect(pressCancelled(0, -10)).toBe(true);
    expect(pressCancelled(7, 7)).toBe(true);
  });
});

describe("signRuns", () => {
  test("a series that stays at or above 0 is one positive run", () => {
    expect(signRuns([5, 0, 3], [0, 2])).toEqual([{ negative: false, points: [[0, 5], [1, 0], [2, 3]] }]);
  });
  test("a series under 0 is one negative run", () => {
    expect(signRuns([-5, 0, -3], [0, 2])).toEqual([{ negative: true, points: [[0, -5], [1, 0], [2, -3]] }]);
  });
  test("a crossing is cut exactly at 0, shared by both runs", () => {
    expect(signRuns([100, -100, -100, 300], [0, 3])).toEqual([
      { negative: false, points: [[0, 100], [0.5, 0]] },
      { negative: true, points: [[0.5, 0], [1, -100], [2, -100], [2.25, 0]] },
      { negative: false, points: [[2.25, 0], [3, 300]] },
    ]);
  });
  test("only the range asked for is cut, and a one-day range is one point", () => {
    expect(signRuns([-1, -1, 4, 4], [1, 3])).toEqual([
      { negative: true, points: [[1, -1], [1.2, 0]] },
      { negative: false, points: [[1.2, 0], [2, 4], [3, 4]] },
    ]);
    expect(signRuns([1, -7], [1, 1])).toEqual([{ negative: true, points: [[1, -7]] }]);
  });
});

describe("firstBelowZero", () => {
  const days = run("2026-12-01", 4);
  test("the first day under 0 with its value", () => {
    expect(firstBelowZero([5, 0, -2, -9], days)).toEqual({ day: "2026-12-03", value: -2 });
  });
  test("null when the series never goes under 0", () => {
    expect(firstBelowZero([5, 0, 2, 9], days)).toBeNull();
  });
});
