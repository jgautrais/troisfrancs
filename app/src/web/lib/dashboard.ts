/**
 * Pure logic of the home page: the two operation sections, their boundaries, and how a row (un)pointed on the page keeps
 * its place until the page is opened again or the day changes.
 */

import { addDays } from "../../shared/day";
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
  /**
   * Set after a reload of a list cut at its limit: the last day the server answered, which may go on beyond the rows.
   * A row kept in place can sit after it.
   */
  cut?: string;
}

export interface HomeSections {
  todo: Section;
  recent: Section;
}

const DAY_MS = 86_400_000;
const parse = (day: string) => Date.parse(`${day}T00:00:00Z`);
const format = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The last day of the month of `day`. */
export function endOfMonth(day: string): string {
  const [y, m] = day.split("-").map(Number);
  return format(Date.UTC(y, m, 0));
}

const daysBetween = (from: string, to: string) => Math.round((parse(to) - parse(from)) / DAY_MS);

/** Not cleared, dated up to 7 days after today, with no lower bound: late operations included. */
export const inTodo = (o: HomeOperation, today: string): boolean => !o.cleared && o.date <= addDays(today, WINDOW_DAYS);

/** Cleared, dated from 7 days before today, with no upper bound: a transaction pointed ahead of its date included. */
export const inRecent = (o: HomeOperation, today: string): boolean => o.cleared && o.date >= addDays(today, -WINDOW_DAYS);

/** Query string of the list for "to clear": oldest first. */
export const todoQuery = (today: string): string =>
  `cleared=no&to=${addDays(today, WINDOW_DAYS)}&sort=date&dir=asc&page=1&pageSize=${SECTION_LIMIT}`;

/** Query string of the list for "recently cleared": newest first. A transfer is one merged row ("A → B"), as on the Operations page. */
export const recentQuery = (today: string): string =>
  `cleared=yes&from=${addDays(today, -WINDOW_DAYS)}&sort=date&dir=desc&page=1&pageSize=${SECTION_LIMIT}`;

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
 * `cut`: the day the list was cut at, when rows follow it: from that day on, no total.
 */
export function groupByDay(rows: HomeOperation[], truncated = false, cut?: string): DayGroup[] {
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
  if (truncated && groups.length > 0) {
    const from = groups.findIndex((g) => g.date === cut);
    for (const g of groups.slice(from === -1 ? -1 : from)) g.total = null;
  }
  return groups;
}

export type SectionKey = keyof HomeSections;

const SECTION_KEYS = ["todo", "recent"] as const;
const otherSection = (key: SectionKey): SectionKey => (key === "todo" ? "recent" : "todo");
const member = (key: SectionKey, o: HomeOperation, today: string): boolean => (key === "todo" ? inTodo(o, today) : inRecent(o, today));

/** True when a row no longer has the pointing its section lists: it was (un)pointed on the page and stays where it is. */
export const isMoved = (key: SectionKey, o: HomeOperation): boolean => o.cleared !== (key === "recent");

/** The rows that stay where they are although their pointing says otherwise. */
export const movedRows = (sections: HomeSections): HomeOperation[] => SECTION_KEYS.flatMap((key) => sections[key].rows.filter((o) => isMoved(key, o)));

/**
 * A row changes in place (its pointing, most of the time): it keeps its section and its position, and both totals follow
 * the sections the operation now really belongs to.
 */
export function updateRow(sections: HomeSections, id: string, patch: Partial<HomeOperation>, today: string): HomeSections {
  const old = SECTION_KEYS.flatMap((key) => sections[key].rows).find((o) => o.id === id);
  if (!old) return sections;
  const next = { ...old, ...patch };
  const of = (key: SectionKey): Section => ({
    ...sections[key],
    rows: sections[key].rows.map((o) => (o.id === id ? next : o)),
    total: sections[key].total + Number(member(key, next, today)) - Number(member(key, old, today)),
  });
  return { todo: of("todo"), recent: of("recent") };
}

/**
 * The sections after the lists were read again. The rows (un)pointed since the page was opened stay in their section, at
 * their place, with their new values, and leave when they were deleted; they never show in the other section too.
 * `previous`: what is on screen. `fresh`: the two lists of the server. `found`: the rows (un)pointed earlier as the server
 * holds them now, for those neither list answers. The totals are the server's.
 */
export function keepInPlace(previous: HomeSections, fresh: HomeSections, found: readonly HomeOperation[] = []): HomeSections {
  const now = new Map([...found, ...fresh.todo.rows, ...fresh.recent.rows].map((o) => [o.id, o]));
  const kept = new Map<string, HomeOperation>();
  for (const key of SECTION_KEYS)
    for (const old of previous[key].rows) {
      const current = isMoved(key, old) ? now.get(old.id) : undefined;
      // A row whose pointing was put back by an edit is an ordinary row again.
      if (current && isMoved(key, current)) kept.set(old.id, current);
    }

  const of = (key: SectionKey): Section => {
    const rows = fresh[key].rows.filter((o) => !kept.has(o.id));
    const after = (a: string, b: string) => (key === "todo" ? a > b : a < b);
    previous[key].rows.forEach((old, index) => {
      const row = isMoved(key, old) ? kept.get(old.id) : undefined;
      if (!row) return;
      // Behind the nearest row that was above it and is still of the same day, else at the head of its day.
      let at = -1;
      for (let i = index - 1; i >= 0 && at === -1; i--) {
        const found = rows.findIndex((o) => o.id === previous[key].rows[i].id && o.date === row.date);
        if (found !== -1) at = found + 1;
      }
      if (at === -1) at = rows.findIndex((o) => o.date === row.date || after(o.date, row.date));
      rows.splice(at === -1 ? rows.length : at, 0, row);
    });
    const { total, rows: answered } = fresh[key];
    return { rows, total, cut: total > answered.length ? answered.at(-1)?.date : undefined };
  };
  return { todo: of("todo"), recent: of("recent") };
}

/**
 * The figures of a section head. `total`: the operations that really belong to it. `shown`: those of its rows that do.
 * `hidden`: those on screen in neither list; a row kept in the other section is on screen, so it is not hidden.
 */
export function sectionCount(sections: HomeSections, key: SectionKey, today: string): { total: number; shown: number; hidden: number } {
  const count = (k: SectionKey) => sections[k].rows.filter((o) => member(key, o, today)).length;
  const shown = count(key);
  const total = sections[key].total;
  return { total, shown, hidden: Math.max(0, total - shown - count(otherSection(key))) };
}

/** English dates read day first, as in the design ("1 December"). */
const intlLocale = (locale: string) => (locale === "en" ? "en-GB" : locale);

/** A day header: "Tuesday, 1 December" or "mardi 1 décembre", in the language of the app. */
export const dayLong = (day: string, locale: string): string =>
  new Intl.DateTimeFormat(intlLocale(locale), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

/** A date inside a row, numeric with two digits: "01/12/2026". */
export const dayShort = (day: string, locale: string): string =>
  new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
