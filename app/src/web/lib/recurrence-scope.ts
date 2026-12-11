import type { Frequency } from "../../shared/recurrence";
import type { RepeatFields } from "./recurrence-form";

/** How far a write on an Occurrence reaches (the `scope` of the API). */
export type Scope = "occurrence" | "following" | "upcoming";

/** What each scope would reach, as `GET /operations/:id/scopes` answers. */
export interface ScopeCounts {
  settled: boolean;
  scheduleId: string;
  slot: string;
  occurrence: { count: 1 };
  following: { count: number; exceptions: number } | null;
  upcoming: { count: number; exceptions: number; from: string } | null;
  schedule: { count: number; exceptions: number; settled: number };
}

/** What `GET /schedules/:id/scopes` answers: the open Occurrences of a Schedule. */
export type ScheduleCounts = Pick<ScopeCounts, "upcoming" | "schedule">;

/** A card of the scope step: the second one is "and the following" (open) or "the upcoming ones" (Settled). */
export interface ScopeOption {
  scope: Scope;
  count: number;
  /** Nothing is left after a Settled occurrence: the card cannot be chosen. */
  disabled: boolean;
}

export function scopeOptions(counts: ScopeCounts): ScopeOption[] {
  const second: ScopeOption = counts.settled
    ? { scope: "upcoming", count: counts.upcoming?.count ?? 0, disabled: !counts.upcoming || counts.upcoming.count === 0 }
    : { scope: "following", count: counts.following?.count ?? 0, disabled: !counts.following || counts.following.count === 0 };
  return [{ scope: "occurrence", count: 1, disabled: false }, second];
}

/** The body of a write on an operation: an Occurrence adds its scope, and the browser's today for the scopes that need it. */
export function scopeBody<T extends object>(body: T, scope: Scope | null, today: string): T & { scope?: Scope; today?: string } {
  if (scope === null) return body;
  return scope === "occurrence" ? { ...body, scope } : { ...body, scope, today };
}

/** The part of a Schedule the rule editor and the banner read. */
export interface ScheduleRule {
  frequency: Frequency;
  interval: number;
  startDate: string;
  anchorDay: number;
  endDate: string | null;
  estimated: boolean;
}

/** The rule block's fields for a stored rule ("N occurrences" is stored as the date of the last one). */
export function ruleFieldsOfSchedule(s: Pick<ScheduleRule, "frequency" | "interval" | "endDate">): RepeatFields {
  return { frequency: s.frequency, interval: String(s.interval), endKind: s.endDate ? "date" : "none", endDate: s.endDate ?? "", count: "12" };
}

/** The date the sentence reads its "on the 5th" from: a monthly rule aims at its anchor day, even when the start slot fell short of it. */
export function ruleSentenceStart(s: Pick<ScheduleRule, "frequency" | "startDate" | "anchorDay">): string {
  return s.frequency === "month" ? `2000-01-${String(s.anchorDay).padStart(2, "0")}` : s.startDate;
}

/**
 * The body of `PATCH /schedules/:id` (the rule editor): the changed content, the rule, the default of the Occurrences
 * (always sent: false must be able to turn it off), the new first Date only when it moved, and the browser's today.
 */
export function scheduleBody(content: object, fields: RepeatFields, estimated: boolean, startDate: string | undefined, today: string) {
  const interval = Number(fields.interval);
  const body: Record<string, unknown> = { ...content, frequency: fields.frequency, interval };
  if (fields.endKind === "date") body.endDate = fields.endDate;
  else if (fields.endKind === "count") body.occurrences = Number(fields.count);
  else body.endDate = null;
  body.estimated = estimated;
  if (startDate !== undefined) body.startDate = startDate;
  body.today = today;
  return body;
}

/** The error codes of the scoped writes: the field they belong to (when one) and the message key. */
export function scopeErrorKey(code: string): { field: "date" | null; key: string } | null {
  switch (code) {
    case "start_in_past": return { field: "date", key: "recur_error_start_past" };
    case "slot_taken": return { field: "date", key: "recur_error_slot_taken" };
    case "no_upcoming_occurrence": return { field: null, key: "recur_error_no_upcoming" };
    case "scope_not_applicable":
    case "invalid_scope": return { field: null, key: "recur_error_scope" };
    default: return null;
  }
}
