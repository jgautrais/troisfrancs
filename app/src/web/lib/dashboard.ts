/** Pure logic of the home page: the two operation sections, their boundaries and how a row moves between them. */

import type { CategoryLabel } from "./category-mark";

export const SECTION_LIMIT = 20;
/** Days ahead of today for "to clear", and days back for "recently cleared". */
export const WINDOW_DAYS = 7;

/** An operation as the list answers it (account name, colour and currency included). */
export interface HomeOperation extends CategoryLabel {
  id: string;
  accountId: string;
  /** Signed integer in minor units. */
  amount: number;
  /** "YYYY-MM-DD". */
  date: string;
  /** Null when the operation has a payee and no description. */
  description: string | null;
  payeeId: string | null;
  payeeName: string | null;
  cleared: boolean;
  /** The amount is approximate; pointing the operation confirms it. */
  estimated?: boolean;
  /** The recurrence this operation is an occurrence of; null or absent for an ordinary operation. */
  scheduleId?: string | null;
  /** The date this occurrence was planned for, whatever its `date` became. */
  slot?: string | null;
  /** An occurrence changed on its own. */
  exception?: boolean;
  /** Set on each side of a transfer, null for an ordinary operation. */
  transfer?: { id: string; counterpartAccountId: string } | null;
  /** True for the one row standing for both sides of a transfer (the source side, `counterpartAccount*` is the target). */
  merged?: boolean;
  counterpartAccountName?: string | null;
  counterpartAccountColor?: string | null;
  accountName: string;
  accountColor: string;
  currency: string;
}

export interface Section {
  rows: HomeOperation[];
  /** Number of operations of the section on the server, whatever the rows loaded. */
  total: number;
}

export interface HomeSections {
  todo: Section;
  recent: Section;
}

const DAY_MS = 86_400_000;
const parse = (day: string) => Date.parse(`${day}T00:00:00Z`);
const format = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A calendar day plus `n` days, never shifted by a time zone. */
export const addDays = (day: string, n: number): string => format(parse(day) + n * DAY_MS);

/** The last day of the month of `day`. */
export function endOfMonth(day: string): string {
  const [y, m] = day.split("-").map(Number);
  return format(Date.UTC(y, m, 0));
}

const daysBetween = (from: string, to: string) => Math.round((parse(to) - parse(from)) / DAY_MS);

/** Not cleared, dated up to 7 days after today, with no lower bound: late operations included. */
export const inTodo = (o: HomeOperation, today: string): boolean => !o.cleared && o.date <= addDays(today, WINDOW_DAYS);

/** Cleared, dated from 7 days before today up to today. */
export const inRecent = (o: HomeOperation, today: string): boolean =>
  o.cleared && o.date >= addDays(today, -WINDOW_DAYS) && o.date <= today;

/** Query string of the list for "to clear": oldest first. */
export const todoQuery = (today: string): string =>
  `cleared=no&to=${addDays(today, WINDOW_DAYS)}&sort=date&dir=asc&page=1&pageSize=${SECTION_LIMIT}`;

/** Query string of the list for "recently cleared": newest first. A transfer is one merged row ("A → B"), as on the Operations page. */
export const recentQuery = (today: string): string =>
  `cleared=yes&from=${addDays(today, -WINDOW_DAYS)}&to=${today}&sort=date&dir=desc&page=1&pageSize=${SECTION_LIMIT}`;

/** Days of delay of a not cleared operation dated before today; 0 when it is not late. */
export function lateDays(o: HomeOperation, today: string): number {
  return !o.cleared && o.date < today ? daysBetween(o.date, today) : 0;
}

export type RelativeDay = "yesterday" | "today" | "tomorrow" | "upcoming";

/** The tag of a day header: a relative word, "upcoming" for a later day, nothing for an older day. */
export function relativeDay(day: string, today: string): RelativeDay | null {
  if (day === today) return "today";
  if (day === addDays(today, -1)) return "yesterday";
  if (day === addDays(today, 1)) return "tomorrow";
  return day > today ? "upcoming" : null;
}

export interface DayGroup {
  date: string;
  rows: HomeOperation[];
  /** Sum of the day, only when every row is in the same account (one currency); null otherwise. A merged transfer is neutral: it does not count. */
  total: number | null;
}

/**
 * Consecutive rows of the same day, in the order given. `truncated`: the section holds more rows than it shows, so its
 * last day may go on beyond the rows and its sum would be wrong: that day has no total (the others are whole days).
 */
export function groupByDay(rows: HomeOperation[], truncated = false): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.date === row.date) last.rows.push(row);
    else groups.push({ date: row.date, rows: [row], total: null });
  }
  for (const g of groups) {
    const counted = g.rows.filter((r) => !r.merged);
    g.total = counted.length > 0 && counted.every((r) => r.accountId === counted[0].accountId) ? counted.reduce((s, r) => s + r.amount, 0) : null;
  }
  if (truncated && groups.length > 0) groups[groups.length - 1].total = null;
  return groups;
}

/** True when a section shows fewer rows than the maximum while the server holds more. */
export const needsRefill = (s: Section): boolean => s.rows.length < Math.min(SECTION_LIMIT, s.total);

function insert(section: Section, o: HomeOperation, before: (a: HomeOperation, b: HomeOperation) => boolean): Section {
  const complete = section.rows.length >= section.total;
  const at = section.rows.findIndex((r) => before(o, r));
  const total = section.total + 1;
  if (at === -1) {
    // After every loaded row: only shown when the section holds all its rows and has room.
    return complete && section.rows.length < SECTION_LIMIT ? { rows: [...section.rows, o], total } : { rows: section.rows, total };
  }
  return { rows: [...section.rows.slice(0, at), o, ...section.rows.slice(at)].slice(0, SECTION_LIMIT), total };
}

function remove(section: Section, id: string): Section {
  return section.rows.some((r) => r.id === id)
    ? { rows: section.rows.filter((r) => r.id !== id), total: section.total - 1 }
    : section;
}

/** The sections once an operation took the state `updated` (its new `cleared`): it leaves one section and may enter the other. */
export function applyCleared(sections: HomeSections, updated: HomeOperation, today: string): HomeSections {
  let todo = remove(sections.todo, updated.id);
  let recent = remove(sections.recent, updated.id);
  if (inTodo(updated, today)) todo = insert(todo, updated, (a, b) => a.date < b.date);
  if (inRecent(updated, today)) recent = insert(recent, updated, (a, b) => a.date >= b.date);
  return { todo, recent };
}

/** English dates read day first, as in the design ("1 December"). */
const intlLocale = (locale: string) => (locale === "en" ? "en-GB" : locale);

/** A day header: "Tuesday, 1 December" or "mardi 1 décembre", in the language of the app. */
export const dayLong = (day: string, locale: string): string =>
  new Intl.DateTimeFormat(intlLocale(locale), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

/** A date inside a row, numeric with two digits: "01/12/2026". */
export const dayShort = (day: string, locale: string): string =>
  new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
