/** Days and groups of the operations table (DESIGN.md, "Operations table"). All dates are "YYYY-MM-DD" calendar days. */

const DAY = 86_400_000;
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);

export function addDays(day: string, count: number): string {
  return new Date(time(day) + count * DAY).toISOString().slice(0, 10);
}

export type DayTag = "today" | "yesterday" | "tomorrow" | "upcoming";

/** The word after a day header: relative for today and its neighbours, "upcoming" for any later day, nothing for the past. */
export function dayTag(day: string, today: string): DayTag | null {
  if (day === today) return "today";
  if (day === addDays(today, -1)) return "yesterday";
  if (day === addDays(today, 1)) return "tomorrow";
  return day > today ? "upcoming" : null;
}

/** Days of delay of a not cleared operation dated before today; 0 for any other. */
export function lateDays(operation: { date: string; cleared: boolean }, today: string): number {
  if (operation.cleared || operation.date >= today) return 0;
  return Math.round((time(today) - time(operation.date)) / DAY);
}

export interface DayGroup<T> {
  date: string;
  rows: T[];
  /** Sum of the whole day as the server computed it, or null when the day mixes accounts (or the server gave none). */
  total: number | null;
}

/**
 * Consecutive rows of the same day make a group (the order of the rows is kept). The total of a day comes from the
 * server (`dayTotals` of the page): a day cut by a page break would be wrong if summed from the rows of one page.
 */
export function groupByDay<T extends { date: string }>(rows: T[], dayTotals: Record<string, number | null>): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.date === row.date) last.rows.push(row);
    else groups.push({ date: row.date, rows: [row], total: dayTotals[row.date] ?? null });
  }
  return groups;
}
