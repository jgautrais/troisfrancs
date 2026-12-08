import { expect, test } from "bun:test";
import {
  SECTION_LIMIT,
  addDays,
  dayLong,
  dayShort,
  applyCleared,
  endOfMonth,
  groupByDay,
  inRecent,
  inTodo,
  lateDays,
  needsRefill,
  recentQuery,
  relativeDay,
  todoQuery,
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

test("days are added across months and years", () => {
  expect(addDays("2026-12-01", 7)).toBe("2026-12-08");
  expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
  expect(addDays("2026-03-03", -7)).toBe("2026-02-24");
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

test("recently cleared: cleared, from today - 7 days to today", () => {
  expect(inRecent(op("a", "2026-11-24", true), today)).toBe(true);
  expect(inRecent(op("b", today, true), today)).toBe(true);
  expect(inRecent(op("c", "2026-11-23", true), today)).toBe(false);
  expect(inRecent(op("d", "2026-12-02", true), today)).toBe(false);
  expect(inRecent(op("e", today, false), today)).toBe(false);
});

test("the queries ask the list for each section", () => {
  expect(todoQuery(today)).toBe("cleared=no&to=2026-12-08&sort=date&dir=asc&page=1&pageSize=20");
  expect(recentQuery(today)).toBe("cleared=yes&from=2026-11-24&to=2026-12-01&sort=date&dir=desc&page=1&pageSize=20");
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

test("pointing moves an operation from to clear to the head of recently cleared", () => {
  const before = sections([op("a", "2026-11-28"), op("b", "2026-11-30")], [op("r", "2026-11-26", true)]);
  const after = applyCleared(before, { ...op("b", "2026-11-30"), cleared: true }, today);
  expect(after.todo.rows.map((o) => o.id)).toEqual(["a"]);
  expect(after.todo.total).toBe(1);
  expect(after.recent.rows.map((o) => o.id)).toEqual(["b", "r"]);
  expect(after.recent.total).toBe(2);
  // The input is not modified.
  expect(before.todo.rows).toHaveLength(2);
});

test("a cleared operation older than 7 days goes to neither section", () => {
  const before = sections([op("a", "2026-11-10")], []);
  const after = applyCleared(before, { ...op("a", "2026-11-10"), cleared: true }, today);
  expect(after.todo).toEqual({ rows: [], total: 0 });
  expect(after.recent).toEqual({ rows: [], total: 0 });
});

test("un-pointing a recent operation brings it back to to clear, in date order", () => {
  const before = sections([op("a", "2026-11-28"), op("c", "2026-12-03")], [op("b", "2026-11-30", true)]);
  const after = applyCleared(before, { ...op("b", "2026-11-30"), cleared: false }, today);
  expect(after.todo.rows.map((o) => o.id)).toEqual(["a", "b", "c"]);
  expect(after.recent.rows).toEqual([]);
});

test("the section never exceeds 20 rows and the total keeps counting", () => {
  const many = Array.from({ length: SECTION_LIMIT }, (_, i) => op(`t${i}`, "2026-11-20"));
  const before = sections([], many, 0, 134);
  const after = applyCleared(before, op("new", "2026-11-30", true), today);
  expect(after.recent.rows).toHaveLength(SECTION_LIMIT);
  expect(after.recent.rows[0].id).toBe("new");
  expect(after.recent.total).toBe(135);
});

test("an operation sorting after the loaded rows of a longer list is only counted", () => {
  const rows = Array.from({ length: SECTION_LIMIT }, (_, i) => op(`t${i}`, "2026-11-20"));
  const before = sections(rows, [], 134, 0);
  const after = applyCleared(before, op("late-one", "2026-12-05"), today);
  expect(after.todo.rows).toHaveLength(SECTION_LIMIT);
  expect(after.todo.rows.some((o) => o.id === "late-one")).toBe(false);
  expect(after.todo.total).toBe(135);
});

test("a section is refilled when it holds fewer rows than it could", () => {
  expect(needsRefill({ rows: [op("a", today)], total: 30 })).toBe(true);
  expect(needsRefill({ rows: [op("a", today)], total: 1 })).toBe(false);
  expect(needsRefill({ rows: Array.from({ length: 20 }, (_, i) => op(`${i}`, today)), total: 134 })).toBe(false);
});

test("days are written in the language of the app, never shifted by a time zone", () => {
  expect(dayLong("2026-12-01", "fr")).toBe("mardi 1 décembre");
  expect(dayLong("2026-12-01", "en")).toMatch(/^Tuesday,? 1 December$/);
  expect(dayShort("2026-12-01", "fr")).toBe("01/12/2026");
  expect(dayShort("2026-12-01", "en")).toBe("01/12/2026");
});
