/**
 * Dates of a recurrence rule, as pure functions on "YYYY-MM-DD" strings (no time of day, no time zone).
 * The server materialises the Occurrences with them; the web app can reuse them for a preview.
 */

export const FREQUENCIES = ["day", "week", "month", "year"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export interface RecurrenceRule {
  /** First slot, and anchor of the day of the month. */
  start: string;
  frequency: Frequency;
  /** At least 1: "every 2 weeks". */
  interval: number;
  /**
   * Day of the month the slots aim at; the day of `start` when absent. It differs when a Schedule is split on a slot that
   * fell short of its anchor: starting on 28 February, it still aims at the 31st (28 February, 31 March).
   */
  anchorDay?: number;
  /** Last day a slot may fall on (included), or null for no end. */
  end: string | null;
}

/** Largest interval accepted ("every 1000 days"); keeps the arithmetic far from any overflow. */
export const INTERVAL_MAX = 1000;
/** Largest "after N occurrences" accepted. */
export const OCCURRENCES_MAX = 1000;

const pad = (n: number, width: number) => String(n).padStart(width, "0");
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

function parts(day: string): [number, number, number] {
  return [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10))];
}

/**
 * The `index`th slot of the rule (0 is the start). The day of the month of the start is the anchor: a month that lacks
 * it gets its last day, and the anchor comes back whenever the month allows it (31 January, 28 February, 31 March).
 * Each slot is computed from the start, never from the previous slot, which is what makes the anchor come back.
 */
export function slotAt(rule: Pick<RecurrenceRule, "start" | "frequency" | "interval" | "anchorDay">, index: number): string {
  const [year, month, startDay] = parts(rule.start);
  const steps = index * rule.interval;
  if (rule.frequency === "day" || rule.frequency === "week") {
    const d = new Date(Date.UTC(year, month - 1, startDay + steps * (rule.frequency === "week" ? 7 : 1)));
    return d.toISOString().slice(0, 10);
  }
  const months = year * 12 + (month - 1) + steps * (rule.frequency === "year" ? 12 : 1);
  const y = Math.floor(months / 12);
  const m = (months % 12) + 1;
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(Math.min(rule.anchorDay ?? startDay, daysInMonth(y, m)), 2)}`;
}

/** The slots of the rule from its start up to `until` (included) and to its end, in order. */
export function slotsUntil(rule: RecurrenceRule, until: string): string[] {
  const limit = rule.end !== null && rule.end < until ? rule.end : until;
  const slots: string[] = [];
  for (let i = 0; ; i++) {
    const slot = slotAt(rule, i);
    // Dates only grow with the index, and four-digit years are the database's limit.
    if (slot.length !== 10 || slot > limit) return slots;
    slots.push(slot);
  }
}

/** The end date a rule "after `count` occurrences" is stored as: the date of the last of them. */
export function endAfterOccurrences(rule: Pick<RecurrenceRule, "start" | "frequency" | "interval">, count: number): string {
  return slotAt(rule, count - 1);
}

/** The horizon of the refill: the last day of the calendar year that follows the year of `today`. */
export function horizonOf(today: string): string {
  return `${pad(Number(today.slice(0, 4)) + 1, 4)}-12-31`;
}

/** Settled: dated before `today` ("YYYY-MM-DD", the user's) or Cleared. A change made through a Schedule never reaches it. */
export const isSettled = (occurrence: { date: string; cleared: boolean }, today: string): boolean => occurrence.cleared || occurrence.date < today;

/**
 * The slot where a split falls for "upcoming occurrences": that of the first Occurrence that is not Settled, in date order
 * (the slot as a tie-break), or undefined when every Occurrence is Settled.
 */
export function firstOpenSlot(occurrences: readonly { date: string; slot: string; cleared: boolean }[], today: string): string | undefined {
  let first: { date: string; slot: string } | undefined;
  for (const o of occurrences) {
    if (isSettled(o, today)) continue;
    if (!first || o.date < first.date || (o.date === first.date && o.slot < first.slot)) first = o;
  }
  return first?.slot;
}

/** The day before `day`: where the old Schedule ends when a split falls on `day`. */
export function dayBefore(day: string): string {
  const [y, m, d] = parts(day);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** The day after `day`. */
export function dayAfter(day: string): string {
  const [y, m, d] = parts(day);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}
