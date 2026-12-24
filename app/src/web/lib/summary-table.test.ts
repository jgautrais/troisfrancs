import { expect, test } from "bun:test";
import { averageMinor, buildSummary, defaultWindow, fitMonths, formatUnits, openingMonth, revealDelta, scrollCues, monthState, monthsBeyondHorizon, monthsOfYear, toUnits, type SummaryApiRow, type SummaryTransferRow } from "./summary-table";
import type { CategoryNode } from "./category-manage";

const months = monthsOfYear(2026);
const cat = (id: string, name: string, subs: string[] = []): CategoryNode => ({
  id,
  name,
  swatch: "blue",
  operationCount: 0,
  subcategories: subs.map((s) => ({ id: `${id}-${s}`, categoryId: id, name: s, operationCount: 0 })),
});
const tree = [cat("c1", "Santé", ["Dentiste", "Pharmacie"]), cat("c2", "Maison")];
const row = (month: number, categoryId: string | null, subcategoryId: string | null, direction: "in" | "out", total: number, estimated = 0): SummaryApiRow => ({
  month: `2026-${String(month).padStart(2, "0")}`,
  categoryId,
  subcategoryId,
  direction,
  total,
  estimated,
});

test("the months of a year are twelve consecutive 'YYYY-MM'", () => {
  expect(months).toHaveLength(12);
  expect([months[0], months[11]]).toEqual(["2026-01", "2026-12"]);
});

test("monthState marks the current month and the future ones from the browser's day", () => {
  expect(months.map((m) => monthState(m, "2026-03-15"))).toEqual([
    "past", "past", "current", "future", "future", "future", "future", "future", "future", "future", "future", "future",
  ]);
});

test("an empty response gives an empty table", () => {
  expect(buildSummary([], tree, months).isEmpty).toBe(true);
  expect(buildSummary([row(1, "c1", null, "out", 5)], tree, months).isEmpty).toBe(false);
});

test("sections split by sign, rows follow the tree order, 'no category' closes the section, empty rows are hidden", () => {
  const t = buildSummary(
    [row(1, "c2", null, "out", 1000), row(1, "c1", null, "out", 500), row(2, null, null, "out", 200), row(1, "c1", null, "in", 700)],
    tree,
    months,
  );
  const [income, expenses] = t.sections;
  expect(income.direction).toBe("in");
  expect(income.rows.map((r) => r.name)).toEqual(["Santé"]);
  expect(expenses.rows.map((r) => [r.kind, r.id])).toEqual([["category", "c1"], ["category", "c2"], ["none", null]]);
  expect(expenses.rows[1].cells[0]).toBe(1000);
  expect(expenses.rows[1].cells[1]).toBe(0);
  expect(expenses.rows[1].total).toBe(1000);
});

test("subcategories: tree order then 'without subcategory'; no chevron without an active subcategory", () => {
  const t = buildSummary(
    [row(1, "c1", "c1-Pharmacie", "out", 300), row(1, "c1", "c1-Dentiste", "out", 100), row(2, "c1", null, "out", 50), row(1, "c2", null, "out", 9)],
    tree,
    months,
  );
  const [, expenses] = t.sections;
  const health = expenses.rows[0];
  expect(health.subrows.map((r) => [r.kind, r.id])).toEqual([["subcategory", "c1-Dentiste"], ["subcategory", "c1-Pharmacie"], ["none", null]]);
  expect(health.total).toBe(450);
  expect(health.subrows[2].cells[1]).toBe(50);
  expect(expenses.rows[1].subrows).toEqual([]);
});

test("section totals and the signed balance come from exact sums, by month and over the period", () => {
  const t = buildSummary([row(1, "c1", null, "in", 700), row(1, "c2", null, "out", 1000), row(2, "c2", null, "out", 100)], tree, months);
  const [income, expenses] = t.sections;
  expect(income.totals.cells.slice(0, 3)).toEqual([700, 0, 0]);
  expect(expenses.totals.cells.slice(0, 3)).toEqual([1000, 100, 0]);
  expect(expenses.totals.total).toBe(1100);
  expect(t.balance.cells.slice(0, 3)).toEqual([-300, -100, 0]);
  expect(t.balance.total).toBe(-400);
});

test("rounded cells need not add up to the rounded total: the total is rounded from the exact sum", () => {
  // Three months of 0.40 EUR: each cell shows 0, the total 1.20 shows 1.
  const t = buildSummary([row(1, "c2", null, "out", 40), row(2, "c2", null, "out", 40), row(3, "c2", null, "out", 40)], tree, months);
  const maison = t.sections[1].rows[0];
  expect(maison.cells.slice(0, 3).map((c) => toUnits(c, 2))).toEqual([0, 0, 0]);
  expect(toUnits(maison.total, 2)).toBe(1);
  expect(toUnits(t.balance.total, 2)).toBe(-1);
});

test("rounding is to the whole unit of the currency, half away from zero, never through a float", () => {
  expect([toUnits(149, 2), toUnits(150, 2), toUnits(-150, 2), toUnits(-149, 2), toUnits(0, 2)]).toEqual([1, 2, -2, -1, 0]);
  expect([toUnits(1499, 3), toUnits(1500, 3), toUnits(7, 0)]).toEqual([1, 2, 7]);
  expect(toUnits(9_007_199_254_740_991, 2)).toBe(90_071_992_547_410);
});

test("the average is the total over the twelve months, rounded from the exact total", () => {
  expect(averageMinor(1200, 12)).toBe(100);
  expect(averageMinor(1250, 12)).toBe(104);
  expect(averageMinor(-1250, 12)).toBe(-104);
  const t = buildSummary([row(1, "c2", null, "out", 1250)], tree, months);
  expect(t.sections[1].rows[0].average).toBe(104);
  expect(t.balance.average).toBe(-104);
});

test("a cell shows whole units with a true minus sign", () => {
  const plain = (s: string) => s.replace(/[  ]/g, " ");
  expect(plain(formatUnits(1234, "EUR", "fr"))).toBe("1 234 €");
  expect(plain(formatUnits(-3, "EUR", "fr"))).toBe("−3 €");
  expect(plain(formatUnits(1234, "USD", "en"))).toBe("$1,234");
});

test("a total out of the safe integer range is refused, never shown rounded", () => {
  const half = Math.ceil(Number.MAX_SAFE_INTEGER / 2);
  // Two months, each safe, whose row total is not.
  expect(() => buildSummary([row(1, "c2", null, "out", half), row(2, "c2", null, "out", half)], tree, months)).toThrow(RangeError);
  // Two rows of one cell.
  expect(() => buildSummary([row(1, "c1", null, "out", half), row(1, "c1", null, "out", half)], tree, months)).toThrow(RangeError);
  // Two categories of one section: the section total.
  expect(() => buildSummary([row(1, "c1", null, "out", half), row(1, "c2", null, "out", half)], tree, months)).toThrow(RangeError);
  expect(buildSummary([row(1, "c1", null, "out", half - 1), row(2, "c1", null, "out", half)], tree, months).sections[1].totals.total).toBe(Number.MAX_SAFE_INTEGER);
});

test("an operation whose category or subcategory the loaded tree lacks is left out, not filed under 'none' (its link would not match)", () => {
  const t = buildSummary(
    [row(1, "gone", null, "out", 100), row(1, "c1", "gone-sub", "out", 40), row(1, "c2", null, "out", 7), row(1, null, null, "out", 3)],
    tree,
    months,
  );
  const expenses = t.sections[1];
  expect(expenses.rows.map((r) => [r.kind, r.id, r.total])).toEqual([["category", "c2", 7], ["none", null, 3]]);
  expect(expenses.totals.total).toBe(10);
});

// The window shown on a phone: three consecutive months, centred on the current one, inside the period.
const rolling = (end: string) => {
  const [y, mo] = end.split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, mo - 1 - (11 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
};
const windowOf = (list: string[], today: string) => {
  const start = defaultWindow(list, today);
  return list.slice(start, start + 3);
};

test("defaultWindow: mid-year shows the month before, the current month and the month after", () => {
  expect(windowOf(months, "2026-06-15")).toEqual(["2026-05", "2026-06", "2026-07"]);
});

test("defaultWindow: January of the current year shows January, February, March", () => {
  expect(windowOf(months, "2026-01-02")).toEqual(["2026-01", "2026-02", "2026-03"]);
});

test("defaultWindow: December of the current year shows October, November, December", () => {
  expect(windowOf(months, "2026-12-31")).toEqual(["2026-10", "2026-11", "2026-12"]);
});

test("defaultWindow: rolling 12 months show the last three", () => {
  expect(windowOf(rolling("2026-06"), "2026-06-15")).toEqual(["2026-04", "2026-05", "2026-06"]);
});

test("defaultWindow: a past year shows October, November, December; a future year the first three months", () => {
  expect(windowOf(monthsOfYear(2025), "2026-06-15")).toEqual(["2025-10", "2025-11", "2025-12"]);
  expect(windowOf(monthsOfYear(2027), "2026-06-15")).toEqual(["2027-01", "2027-02", "2027-03"]);
});

const accounts = [
  { id: "a1", name: "Courant", color: "blue" },
  { id: "a2", name: "Livret", color: "green" },
  { id: "a3", name: "Espèces", color: "red" },
];
const move = (month: number, accountId: string, total: number): SummaryTransferRow => ({ month: `2026-${String(month).padStart(2, "0")}`, accountId, total, estimated: 0 });

test("no transfer, no Transfers section", () => {
  expect(buildSummary([row(1, "c1", null, "out", 5)], tree, months, [], accounts).transfers).toBeNull();
});

test("the Transfers section has one signed net row per outside account, in the order of the accounts list, labelled by the sign of the net", () => {
  const t = buildSummary([], tree, months, [move(2, "a3", -300), move(1, "a2", 500), move(3, "a2", -200), move(1, "a3", 100)], accounts);
  expect(t.isEmpty).toBe(false);
  expect(t.transfers!.rows.map((r) => [r.accountId, r.name, r.direction, r.total])).toEqual([
    ["a2", "Livret", "in", 300],
    ["a3", "Espèces", "out", -200],
  ]);
  expect(t.transfers!.rows[0].cells.slice(0, 4)).toEqual([500, 0, -200, 0]);
  expect(t.transfers!.totals.cells.slice(0, 4)).toEqual([600, -300, -200, 0]);
  expect(t.transfers!.totals.total).toBe(100);
});

test("the Balance row counts the transfers: income - expenses + net transfers; the Average is the total over the months", () => {
  const t = buildSummary([row(1, null, null, "in", 1000), row(1, null, null, "out", 400)], tree, months, [move(1, "a2", -250), move(2, "a2", 100)], accounts);
  expect(t.balance.cells.slice(0, 3)).toEqual([350, 100, 0]);
  expect(t.balance.total).toBe(450);
  expect(t.transfers!.totals.average).toBe(averageMinor(-150, 12));
  expect(t.transfers!.rows[0].average).toBe(averageMinor(-150, 12));
});

test("a table with transfers only is not empty; an account unknown to the list keeps its figures (and sorts last)", () => {
  const t = buildSummary([], tree, months, [move(1, "gone", 10), move(1, "a1", 5)], accounts);
  expect(t.isEmpty).toBe(false);
  expect(t.transfers!.rows.map((r) => r.accountId)).toEqual(["a1", "gone"]);
  expect(t.balance.total).toBe(15);
});

test("a row whose net is zero over the year but not each month keeps both signs in its cells", () => {
  const t = buildSummary([], tree, months, [move(1, "a2", 100), move(2, "a2", -100)], accounts);
  expect(t.transfers!.rows[0]).toMatchObject({ total: 0, direction: "even", cells: [100, -100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
});

test("transfer sums refuse to leave the safe integer range", () => {
  expect(() => buildSummary([], tree, months, [move(1, "a2", Number.MAX_SAFE_INTEGER), move(1, "a3", 1)], accounts)).toThrow(RangeError);
});

test("openingMonth: the smallest scroll that shows the current month and the next one", () => {
  expect(openingMonth(months, "2026-03-10", 6)).toBe(0); // March already shows from January
  expect(openingMonth(months, "2026-05-10", 6)).toBe(0); // June is the sixth
  expect(openingMonth(months, "2026-06-10", 6)).toBe(1); // July comes in
  expect(openingMonth(months, "2026-10-10", 6)).toBe(5);
});

test("openingMonth: the current month last in the period ends the view; with room for one month, it shows the current one", () => {
  expect(openingMonth(months, "2026-12-31", 6)).toBe(6);
  expect(openingMonth(rolling("2026-06"), "2026-06-15", 5)).toBe(7);
  expect(openingMonth(months, "2026-04-10", 1)).toBe(3);
});

test("openingMonth: a past period opens on its last months, a future one on its first", () => {
  expect(openingMonth(monthsOfYear(2025), "2026-06-15", 7)).toBe(5);
  expect(openingMonth(monthsOfYear(2027), "2026-06-15", 7)).toBe(0);
  expect(openingMonth(months, "2026-06-15", 12)).toBe(0);
});

test("fitMonths: a whole number of months fills the room, never narrower than the natural width", () => {
  expect(fitMonths(700, 96, 12)).toEqual({ count: 7, width: 100 });
  expect(fitMonths(672, 96, 12)).toEqual({ count: 7, width: 96 });
  expect(fitMonths(671, 96, 12)).toEqual({ count: 6, width: 111.828125 }); // rounded down to 1/64 px
  expect(fitMonths(80, 96, 12)).toEqual({ count: 1, width: 96 });
  expect(fitMonths(1200, 96, 12)).toEqual({ count: 12, width: 100 });
});

// A 768px box, a table of 1241px whose last column (the Average, 90px) sits after the pinned Total.
test("scrollCues: nothing when everything fits", () => {
  expect(scrollCues(0, 768, 768, 90)).toEqual({ before: false, under: false, after: false });
  expect(scrollCues(0, 769, 768, 90)).toEqual({ before: false, under: false, after: false });
});

test("scrollCues: months under the Total, then only the Average beyond the edge, never both", () => {
  expect(scrollCues(0, 1241, 768, 90)).toEqual({ before: false, under: true, after: false });
  expect(scrollCues(200, 1241, 768, 90)).toEqual({ before: true, under: true, after: false });
  expect(scrollCues(383, 1241, 768, 90)).toEqual({ before: true, under: false, after: true });
  // A browser that keeps whole pixels scrolls a little short of the last month: still no month under the Total.
  expect(scrollCues(138, 1139, 924, 75.8)).toEqual({ before: true, under: false, after: true });
  expect(scrollCues(430, 1241, 768, 90)).toEqual({ before: true, under: false, after: true });
  expect(scrollCues(473, 1241, 768, 90)).toEqual({ before: true, under: false, after: false });
});

test("revealDelta: how far to scroll so an element clears the pinned columns", () => {
  expect(revealDelta(300, 360, 200, 600)).toBe(0);
  expect(revealDelta(150, 210, 200, 600)).toBe(-50);
  expect(revealDelta(570, 630, 200, 600)).toBe(30);
  expect(revealDelta(150, 700, 200, 600)).toBe(-50); // wider than the room: its start first
});

test("a cell with an estimated operation is marked; the mark climbs to its parent row, the Total, the Average, the section total and the balance", () => {
  const t = buildSummary(
    [row(1, "c1", "c1-Dentiste", "out", 500, 1), row(1, "c1", "c1-Pharmacie", "out", 100), row(2, "c2", null, "out", 70), row(1, "c2", null, "in", 900)],
    tree,
    months,
  );
  const [income, expenses] = t.sections;
  const sante = expenses.rows[0];
  expect(sante.subrows.map((s) => s.marks[0])).toEqual([true, false]);
  expect(sante.marks.map((m, i) => (m ? i : -1)).filter((i) => i >= 0)).toEqual([0]);
  expect([sante.estimated, sante.subrows[0].estimated, sante.subrows[1].estimated]).toEqual([true, true, false]);
  const maison = expenses.rows[1];
  expect([maison.estimated, maison.marks.some(Boolean)]).toEqual([false, false]);
  expect(expenses.totals.marks.map(Number)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  expect(expenses.totals.estimated).toBe(true);
  expect(income.totals.estimated).toBe(false);
  expect(t.balance.marks.map(Number)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  expect(t.balance.estimated).toBe(true);
  // The sums stay exact: the mark changes nothing in them.
  expect(expenses.totals.total).toBe(670);
  expect(t.balance.total).toBe(900 - 670);
});

test("nothing is marked without an estimated operation, whatever the dates", () => {
  const t = buildSummary([row(11, "c1", null, "out", 500), row(1, null, null, "in", 9)], tree, months);
  for (const l of [...t.sections.flatMap((s) => [...s.rows, s.totals]), t.balance]) {
    expect(l.estimated).toBe(false);
    expect(l.marks.some(Boolean)).toBe(false);
  }
});

test("an estimated transfer marks its net, the transfer total and the balance of its month only", () => {
  const t = buildSummary(
    [row(1, "c1", null, "in", 1000)],
    tree,
    months,
    [
      { month: "2026-02", accountId: "a2", total: -400, estimated: 1 },
      { month: "2026-03", accountId: "a2", total: -60, estimated: 0 },
    ],
    [{ id: "a2", name: "Livret" }],
  );
  expect(t.transfers!.rows[0].marks.map(Number).slice(0, 4)).toEqual([0, 1, 0, 0]);
  expect(t.transfers!.totals.marks.map(Number).slice(0, 4)).toEqual([0, 1, 0, 0]);
  expect(t.balance.marks.map(Number).slice(0, 4)).toEqual([0, 1, 0, 0]);
  expect(t.balance.estimated).toBe(true);
  expect(t.sections[0].totals.estimated).toBe(false);
});

test("monthsBeyondHorizon lists the months that end after the horizon, none without one", () => {
  expect(monthsBeyondHorizon(monthsOfYear(2027), "2027-12-31")).toEqual([]);
  expect(monthsBeyondHorizon(monthsOfYear(2028), "2027-12-31")).toEqual(monthsOfYear(2028));
  expect(monthsBeyondHorizon([...monthsOfYear(2027).slice(9), ...monthsOfYear(2028).slice(0, 2)], "2027-12-31")).toEqual(["2028-01", "2028-02"]);
  expect(monthsBeyondHorizon(monthsOfYear(2028), null)).toEqual([]);
  // A horizon inside a month leaves that month partial; the leap February ends on the 29th.
  expect(monthsBeyondHorizon(["2028-01", "2028-02", "2028-03"], "2028-02-28")).toEqual(["2028-02", "2028-03"]);
  expect(monthsBeyondHorizon(["2028-02", "2028-03"], "2028-02-29")).toEqual(["2028-03"]);
});

test("a subcategory row carries the colour of its category; 'no category' and transfers have none", () => {
  const t = buildSummary([row(1, "c1", "c1-Pharmacie", "out", 300), row(2, "c1", null, "out", 50), row(1, null, null, "out", 9)], tree, months);
  const [, expenses] = t.sections;
  const [health, none] = expenses.rows;
  expect(health.swatch).toBe("blue");
  expect(health.subrows.map((r) => [r.kind, r.swatch])).toEqual([["subcategory", "blue"], ["none", "blue"]]);
  expect(none.swatch).toBeNull();
});

const budgetRow = (month: number, categoryId: string, subcategoryId: string | null, total: number, remainder: number, estimated = 0): SummaryApiRow => ({ ...row(month, categoryId, subcategoryId, "out", total, estimated), remainder });

test("a Budget remainder on a subcategory is marked in its cell and in every line it feeds, apart from the estimated mark", () => {
  const t = buildSummary([budgetRow(12, "c1", "c1-Pharmacie", 2000, 1500), row(12, "c1", "c1-Dentiste", "out", 100)], tree, months);
  const [, expenses] = t.sections;
  const [health] = expenses.rows;
  const pharmacy = health.subrows.find((s) => s.id === "c1-Pharmacie")!;
  const dentist = health.subrows.find((s) => s.id === "c1-Dentiste")!;
  expect(pharmacy.cells[11]).toBe(2000);
  expect(pharmacy.budgets[11]).toBe(true);
  expect(pharmacy.budget).toBe(true);
  expect(pharmacy.estimated).toBe(false);
  expect(dentist.budget).toBe(false);
  // The category cell, the totals of the section and the balance carry the mark; the sums stay exact.
  expect([health.cells[11], health.budgets[11], health.budgets[10], health.budget]).toEqual([2100, true, false, true]);
  expect(expenses.totals.budgets[11]).toBe(true);
  expect(expenses.totals.budget).toBe(true);
  expect(t.balance.budgets[11]).toBe(true);
  expect(t.balance.cells[11]).toBe(-2100);
});

test("a Budget remainder on a whole category belongs to the category row alone, no 'without subcategory' row", () => {
  const t = buildSummary([row(12, "c1", "c1-Pharmacie", "out", 300), budgetRow(12, "c1", null, 4000, 4000)], tree, months);
  const [health] = t.sections[1].rows;
  expect(health.cells[11]).toBe(4300);
  expect(health.budgets[11]).toBe(true);
  expect(health.subrows.map((s) => s.id)).toEqual(["c1-Pharmacie"]);
  expect(health.subrows[0].budget).toBe(false);
  // With operations of its own in the same cell, those stay in "without subcategory" and the remainder stays out of it.
  const both = buildSummary([row(12, "c1", "c1-Pharmacie", "out", 300), budgetRow(12, "c1", null, 4050, 4000, 1)], tree, months);
  const [h2] = both.sections[1].rows;
  expect(h2.cells[11]).toBe(4350);
  const none = h2.subrows.find((s) => s.kind === "none")!;
  expect([none.cells[11], none.budget, none.marks[11]]).toEqual([50, false, true]);
  expect([h2.marks[11], h2.budgets[11]]).toEqual([true, true]);
});

test("a table without Budget has no Budget mark", () => {
  const t = buildSummary([row(1, "c1", null, "out", 500, 1)], tree, months);
  expect(t.sections[1].rows[0].budget).toBe(false);
  expect(t.balance.budget).toBe(false);
});
