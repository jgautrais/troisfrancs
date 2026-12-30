import { expect, test } from "bun:test";
import {
  SECTION_LIMIT,
  dayLong,
  dayShort,
  endOfMonth,
  groupByDay,
  inRecent,
  inTodo,
  lateDays,
  recentQuery,
  relativeDay,
  todoQuery,
  isMoved,
  keepInPlace,
  movedRows,
  sectionCount,
  updateRow,
  type HomeOperation,
  type HomeSections,
} from "./dashboard";

const today = "2026-12-01";

const op = (id: string, date: string, cleared = false, extra: Partial<HomeOperation> = {}): HomeOperation => ({
  id,
  accountId: "a1",
  amount: -1000,
  date,
  description: `op ${id}`,
  payeeId: null,
  payeeName: null,
  cleared,
  accountName: "Checking",
  accountColor: "blue",
  currency: "EUR",
  categoryId: null,
  subcategoryId: null,
  categoryName: null,
  categorySwatch: null,
  subcategoryName: null,
  ...extra,
});

test("the end of the month follows the calendar", () => {
  expect(endOfMonth("2026-12-01")).toBe("2026-12-31");
  expect(endOfMonth("2026-02-10")).toBe("2026-02-28");
  expect(endOfMonth("2028-02-10")).toBe("2028-02-29");
  expect(endOfMonth("2026-04-30")).toBe("2026-04-30");
});

test("to clear: not cleared, up to today + 7 days, with no lower bound", () => {
  expect(inTodo(op("a", "2020-01-01"), today)).toBe(true);
  expect(inTodo(op("b", "2026-11-30"), today)).toBe(true);
  expect(inTodo(op("c", today), today)).toBe(true);
  expect(inTodo(op("d", "2026-12-08"), today)).toBe(true);
  expect(inTodo(op("e", "2026-12-09"), today)).toBe(false);
  expect(inTodo(op("f", today, true), today)).toBe(false);
});

test("recently cleared: cleared, from today - 7 days, with no upper bound", () => {
  expect(inRecent(op("a", "2026-11-24", true), today)).toBe(true);
  expect(inRecent(op("b", today, true), today)).toBe(true);
  expect(inRecent(op("c", "2026-11-23", true), today)).toBe(false);
  expect(inRecent(op("d", "2027-03-02", true), today)).toBe(true);
  expect(inRecent(op("e", today, false), today)).toBe(false);
});

test("the queries ask the list for each section", () => {
  expect(todoQuery(today)).toBe("cleared=no&to=2026-12-08&sort=date&dir=asc&page=1&pageSize=20");
  expect(recentQuery(today)).toBe("cleared=yes&from=2026-11-24&sort=date&dir=desc&page=1&pageSize=20");
});

test("late: only a not cleared operation before today, with its number of days", () => {
  expect(lateDays(op("a", "2026-11-28"), today)).toBe(3);
  expect(lateDays(op("b", today), today)).toBe(0);
  expect(lateDays(op("c", "2026-12-03"), today)).toBe(0);
  expect(lateDays(op("d", "2026-11-28", true), today)).toBe(0);
});

test("relative words only for yesterday, today and tomorrow, then upcoming", () => {
  expect(relativeDay("2026-11-30", today)).toBe("yesterday");
  expect(relativeDay(today, today)).toBe("today");
  expect(relativeDay("2026-12-02", today)).toBe("tomorrow");
  expect(relativeDay("2026-12-05", today)).toBe("upcoming");
  expect(relativeDay("2026-11-20", today)).toBeNull();
});

test("rows are grouped by day, the total only when one account", () => {
  const rows = [
    op("a", "2026-11-28", false, { amount: -500 }),
    op("b", "2026-11-28", false, { amount: -250 }),
    op("c", "2026-11-30", false, { accountId: "a2" }),
    op("d", "2026-11-30", false),
  ];
  const groups = groupByDay(rows);
  expect(groups.map((g) => g.date)).toEqual(["2026-11-28", "2026-11-30"]);
  expect(groups[0].total).toBe(-750);
  expect(groups[1].total).toBeNull();
});

test("a merged transfer is neutral: it does not count in the total of its day, and a day of transfers only has none", () => {
  const merged = { merged: true, transfer: { id: "t", counterpartAccountId: "a2" }, amount: -20000 };
  const groups = groupByDay([op("a", "2026-11-28", false, { amount: -500 }), op("t", "2026-11-28", false, merged), op("u", "2026-11-30", false, merged)]);
  expect(groups.map((g) => g.total)).toEqual([-500, null]);
});

test("a section cut at its limit hides the total of its last day, which may go on beyond the rows", () => {
  const rows = [op("a", "2026-11-28"), op("b", "2026-11-28"), op("c", "2026-11-30")];
  expect(groupByDay(rows, true).map((g) => g.total)).toEqual([-2000, null]);
  expect(groupByDay(rows, false).map((g) => g.total)).toEqual([-2000, -1000]);
});

const sections = (todo: HomeOperation[], recent: HomeOperation[], todoTotal = todo.length, recentTotal = recent.length): HomeSections => ({
  todo: { rows: todo, total: todoTotal },
  recent: { rows: recent, total: recentTotal },
});

const ids = (s: HomeSections) => [s.todo.rows.map((o) => o.id), s.recent.rows.map((o) => o.id)];

test("a pointed row stays where it is, both totals follow where it now belongs", () => {
  const before = sections([op("a", "2026-11-28"), op("b", "2026-11-30")], [op("r", "2026-11-26", true)]);
  const after = updateRow(before, "a", { cleared: true }, today);
  expect(ids(after)).toEqual([["a", "b"], ["r"]]);
  expect([after.todo.total, after.recent.total]).toEqual([1, 2]);
  expect(movedRows(after).map((o) => o.id)).toEqual(["a"]);
  // The input is not modified, and a second click brings everything back.
  expect(before.todo.rows[0].cleared).toBe(false);
  expect(updateRow(after, "a", { cleared: false }, today)).toEqual(before);
});

test("a row pointed too late counts in neither section, an unpointed one far ahead neither", () => {
  const late = updateRow(sections([op("a", "2026-11-10")], []), "a", { cleared: true }, today);
  expect([late.todo.total, late.recent.total]).toEqual([0, 0]);
  const ahead = updateRow(sections([], [op("f", "2027-01-15", true)]), "f", { cleared: false }, today);
  expect([ahead.todo.total, ahead.recent.total]).toEqual([0, 0]);
  expect(isMoved("recent", ahead.recent.rows[0])).toBe(true);
});

test("an unknown row changes nothing", () => {
  const before = sections([op("a", today)], []);
  expect(updateRow(before, "zz", { cleared: true }, today)).toBe(before);
});

test("after a reload a pointed row keeps its place, updated, and shows in one section only", () => {
  const shown = sections([op("a", "2026-11-28"), op("b", "2026-11-28"), op("c", "2026-11-28")], [op("r", "2026-11-26", true)]);
  const pointed = updateRow(shown, "b", { cleared: true }, today);
  const fresh = sections(
    [op("a", "2026-11-28"), op("c", "2026-11-28"), op("n", "2026-11-30")],
    [op("b", "2026-11-28", true, { amount: -42 }), op("r", "2026-11-26", true)],
  );
  const after = keepInPlace(pointed, fresh);
  expect(ids(after)).toEqual([["a", "b", "c", "n"], ["r"]]);
  expect(after.todo.rows[1].amount).toBe(-42);
  expect([after.todo.total, after.recent.total]).toEqual([3, 2]);
});

test("a kept row that neither list answers is taken from what was found, and leaves when it was deleted", () => {
  const shown = updateRow(sections([op("old", "2026-11-01"), op("a", "2026-11-28")], []), "old", { cleared: true }, today);
  const fresh = sections([op("a", "2026-11-28")], []);
  expect(ids(keepInPlace(shown, fresh, [op("old", "2026-11-01", true)]))).toEqual([["old", "a"], []]);
  expect(ids(keepInPlace(shown, fresh))).toEqual([["a"], []]);
});

test("a kept row whose date changed goes to its new day, in the same section", () => {
  const shown = updateRow(sections([op("a", "2026-11-28"), op("b", "2026-11-29"), op("c", "2026-11-30")], []), "a", { cleared: true }, today);
  const after = keepInPlace(shown, sections([op("b", "2026-11-29"), op("c", "2026-11-30")], [op("a", "2026-11-30", true)]));
  expect(ids(after)).toEqual([["b", "a", "c"], []]);
});

test("a row unpointed among the recent ones stays there, newest first", () => {
  const shown = updateRow(sections([], [op("x", "2026-12-04", true), op("y", "2026-11-30", true), op("z", "2026-11-28", true)]), "y", { cleared: false }, today);
  const after = keepInPlace(shown, sections([op("y", "2026-11-30")], [op("x", "2026-12-04", true), op("z", "2026-11-28", true)]));
  expect(ids(after)).toEqual([[], ["x", "y", "z"]]);
});

test("a pointing put back by an edit makes an ordinary row again", () => {
  const shown = updateRow(sections([op("a", "2026-11-28")], []), "a", { cleared: true }, today);
  expect(ids(keepInPlace(shown, sections([op("a", "2026-11-28")], [])))).toEqual([["a"], []]);
});

test("a row kept in the other section is not hidden: no 'N of M' because of it", () => {
  const shown = updateRow(sections([op("a", "2026-11-28"), op("b", "2026-11-28")], [op("r", "2026-11-26", true)]), "a", { cleared: true }, today);
  expect(sectionCount(shown, "todo", today)).toEqual({ total: 1, shown: 1, hidden: 0 });
  expect(sectionCount(shown, "recent", today)).toEqual({ total: 2, shown: 1, hidden: 0 });
});

test("a list cut at its limit still says how many it shows", () => {
  const rows = Array.from({ length: SECTION_LIMIT }, (_, i) => op(`t${i}`, "2026-11-20"));
  const shown = updateRow(sections(rows, [], 134, 0), "t0", { cleared: true }, today);
  expect(sectionCount(shown, "todo", today)).toEqual({ total: 133, shown: 19, hidden: 114 });
});

test("after a reload of a cut list, no day from the cut on has a total, and no row shows twice", () => {
  const first = [op("a", "2026-11-20"), op("b", "2026-11-22")];
  const pointed = updateRow(sections(first, [], 30, 0), "b", { cleared: true }, today);
  // Older transactions were added: the server's page now ends before the day of the row kept in place.
  const after = keepInPlace(pointed, sections([op("n", "2026-11-19"), op("a", "2026-11-20")], [op("b", "2026-11-22", true)], 31, 1));
  expect(ids(after)).toEqual([["n", "a", "b"], []]);
  expect(after.todo.cut).toBe("2026-11-20");
  expect(groupByDay(after.todo.rows, true, after.todo.cut).map((g) => g.total)).toEqual([-1000, null, null]);
  expect(keepInPlace(pointed, sections([op("a", "2026-11-20")], [], 1, 0)).todo.cut).toBeUndefined();
});

test("days are written in the language of the app, never shifted by a time zone", () => {
  expect(dayLong("2026-12-01", "fr")).toBe("mardi 1 décembre");
  expect(dayLong("2026-12-01", "en")).toMatch(/^Tuesday,? 1 December$/);
  expect(dayShort("2026-12-01", "fr")).toBe("01/12/2026");
  expect(dayShort("2026-12-01", "en")).toBe("01/12/2026");
});
