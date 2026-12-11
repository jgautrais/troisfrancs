import { isValidDay } from "../../shared/day";
import { FREQUENCIES, INTERVAL_MAX, OCCURRENCES_MAX, endAfterOccurrences, horizonOf, slotsUntil, type Frequency, type RecurrenceRule } from "../../shared/recurrence";

export type EndKind = "none" | "date" | "count";
export type RepeatField = "interval" | "endDate" | "count";

/** The "Repeat" block of the operation dialog, as typed: the numbers stay text until validated. */
export interface RepeatFields {
  frequency: Frequency;
  interval: string;
  endKind: EndKind;
  endDate: string;
  count: string;
}

export interface RepeatError {
  field: RepeatField;
  key: string;
}

export const newRepeatFields = (): RepeatFields => ({ frequency: "month", interval: "1", endKind: "none", endDate: "", count: "12" });

const whole = (text: string) => (/^\s*\d+\s*$/.test(text) ? Number(text) : NaN);

/** The field errors of the block, in the order of the fields; `start` is the date of the first occurrence. */
export function validateRepeat(fields: RepeatFields, start: string): RepeatError[] {
  const errors: RepeatError[] = [];
  const interval = whole(fields.interval);
  if (!Number.isInteger(interval) || interval < 1) errors.push({ field: "interval", key: "recur_error_interval" });
  else if (interval > INTERVAL_MAX) errors.push({ field: "interval", key: "recur_error_interval_max" });
  if (fields.endKind === "date") {
    if (!isValidDay(fields.endDate)) errors.push({ field: "endDate", key: "recur_error_end_missing" });
    else if (isValidDay(start) && fields.endDate < start) errors.push({ field: "endDate", key: "recur_error_end_before" });
  }
  if (fields.endKind === "count") {
    const count = whole(fields.count);
    if (!Number.isInteger(count) || count < 1) errors.push({ field: "count", key: "recur_error_count" });
    else if (count > OCCURRENCES_MAX) errors.push({ field: "count", key: "recur_error_count_max" });
  }
  return errors;
}

/** The rule as the API takes it (`repeat` of an operation, body of `/repeat`); the fields must be valid. */
export interface RepeatBody {
  frequency: Frequency;
  interval: number;
  endDate?: string;
  occurrences?: number;
  /** Sent only when set. */
  estimated?: boolean;
}

export function repeatBody(fields: RepeatFields, estimated: boolean): RepeatBody {
  const body: RepeatBody = { frequency: fields.frequency, interval: whole(fields.interval) };
  if (fields.endKind === "date") body.endDate = fields.endDate;
  if (fields.endKind === "count") body.occurrences = whole(fields.count);
  if (estimated) body.estimated = true;
  return body;
}

/** The server's error codes of a repeat request: the field they belong to (when one) and the message key. */
export function repeatErrorKey(code: string): { field: RepeatField | "date" | null; key: string } | null {
  switch (code) {
    case "invalid_interval": return { field: "interval", key: "recur_error_interval" };
    case "invalid_end_date": return { field: "endDate", key: "recur_error_end_before" };
    case "invalid_occurrences": return { field: "count", key: "recur_error_count" };
    case "start_beyond_horizon": return { field: "date", key: "recur_error_start_beyond" };
    case "too_many_occurrences": return { field: null, key: "recur_error_too_many" };
    case "already_recurring": return { field: null, key: "recur_error_already" };
    default: return null;
  }
}

/** The rule as the sentence and the counts see it; invalid fields fall back to "every 1", "no end". */
export function ruleOf(fields: RepeatFields, start: string): RecurrenceRule {
  const interval = whole(fields.interval);
  const rule: RecurrenceRule = { start, frequency: fields.frequency, interval: Number.isInteger(interval) && interval >= 1 && interval <= INTERVAL_MAX ? interval : 1, end: null };
  if (fields.endKind === "date" && isValidDay(fields.endDate) && fields.endDate >= start) rule.end = fields.endDate;
  if (fields.endKind === "count") {
    const count = whole(fields.count);
    if (Number.isInteger(count) && count >= 1 && count <= OCCURRENCES_MAX) {
      const last = endAfterOccurrences(rule, count);
      if (isValidDay(last)) rule.end = last;
    }
  }
  return rule;
}

/** The slots the server creates now: from the start to the horizon of `today`, or to the end when it comes first. */
export const createdSlots = (fields: RepeatFields, start: string, today: string): string[] => (isValidDay(start) ? slotsUntil(ruleOf(fields, start), horizonOf(today)) : []);

/** Where the sentence and the hint get their words: the catalog of the page, a stub in the tests. */
export interface RuleTexts {
  every: (frequency: Frequency, interval: number) => string;
  /** "le 5", "le jeudi", "le 14 mars"; null for a daily rule. */
  on: (frequency: Frequency, day: string, interval: number) => string | null;
  end: (kind: EndKind, endDate: string, count: number) => string;
  shortMonth: string;
  leapDay: string;
}


/** The note a day that some months lack calls for ("or the last day of shorter months", the leap day); "" when none. */
function calendarNote(frequency: Frequency, day: string, texts: RuleTexts): string {
  if (day.slice(5) === "02-29") return frequency === "year" ? texts.leapDay : "";
  const lastDaysOfMonth = Number(day.slice(8, 10)) >= 29;
  return (frequency === "month" || frequency === "year") && lastDaysOfMonth ? texts.shortMonth : "";
}

/** The rule's words without its end: "Tous les mois, le 5" (the Frequency column of the Recurrences page). */
export function ruleFrequencyText(fields: RepeatFields, start: string, texts: RuleTexts): string {
  const day = isValidDay(start) ? start : "2000-01-01";
  const rule = ruleOf(fields, day);
  const parts = [texts.every(rule.frequency, rule.interval)];
  const on = texts.on(rule.frequency, day, rule.interval);
  if (on) {
    const note = calendarNote(rule.frequency, day, texts);
    parts.push(note ? `${on} ${note}` : on);
  }
  return parts.join(", ");
}

/** The sentence of a rule: "Tous les mois, le 5, sans fin". Only the valid part of the fields counts. */
export function ruleSentence(fields: RepeatFields, start: string, texts: RuleTexts): string {
  const day = isValidDay(start) ? start : "2000-01-01";
  const rule = ruleOf(fields, day);
  const kind = rule.end === null ? "none" : fields.endKind;
  return `${ruleFrequencyText(fields, start, texts)}, ${texts.end(kind, rule.end ?? "", fields.endKind === "count" ? whole(fields.count) : 0)}`;
}

/** What the hint under the sentence says: how many occurrences, up to when they are made. */
export interface RuleHint {
  /** The total, when the rule has an end within reach; null without end. */
  total: number | null;
  last: string | null;
  horizon: string;
  /** The end lies past the horizon: the following occurrences come over time. */
  beyondHorizon: boolean;
}

export function ruleHint(fields: RepeatFields, start: string, today: string): RuleHint {
  const day = isValidDay(start) ? start : today;
  const rule = ruleOf(fields, day);
  const horizon = horizonOf(today);
  if (rule.end === null) return { total: null, last: null, horizon, beyondHorizon: false };
  // A far end is not counted slot by slot beyond a century: the count only matters for the sentence of a sane rule.
  const all = slotsUntil(rule, rule.end > `${Number(day.slice(0, 4)) + 100}-12-31` ? `${Number(day.slice(0, 4)) + 100}-12-31` : rule.end);
  return { total: all.length, last: all.at(-1) ?? null, horizon, beyondHorizon: !!all.at(-1) && all.at(-1)! > horizon };
}

export { FREQUENCIES };
