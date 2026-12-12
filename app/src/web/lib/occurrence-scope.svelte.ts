import { fetchOccurrenceScopes, fetchSchedule, fetchScheduleScopes, type ScheduleValues } from "./operations-api";
import { scopeOptions, type ScheduleCounts, type Scope, type ScopeCounts } from "./recurrence-scope";

/**
 * What an occurrence of a recurrence belongs to: its Schedule, how many occurrences each scope reaches, and the scope
 * the person chose in the scope step of an edit or a deletion (DESIGN.md, "Editing an occurrence and its rule").
 */
export class OccurrenceScope {
  counts = $state<ScopeCounts | null>(null);
  schedule = $state<ScheduleValues | null>(null);
  scheduleCounts = $state<ScheduleCounts | null>(null);
  chosen = $state<Scope>("occurrence");
  kind = $state<"edit" | "delete">("edit");

  options = $derived(this.counts ? scopeOptions(this.counts) : []);
  chosenCount = $derived(this.options.find((o) => o.scope === this.chosen)?.count ?? 1);
  upcoming = $derived(this.scheduleCounts?.upcoming ?? null);
  upcomingCount = $derived(this.scheduleCounts?.schedule.count ?? 0);

  /** Reads the Schedule and what it holds, for the rule editor opened from the Recurrences page. */
  async loadRule(workspaceId: string, scheduleId: string, today: string) {
    [this.schedule, this.scheduleCounts] = await Promise.all([
      fetchSchedule(workspaceId, scheduleId).catch(() => null),
      fetchScheduleScopes(workspaceId, scheduleId, today).catch(() => null),
    ]);
  }

  /** Reads what the occurrence belongs to: its rule, and how many occurrences each scope reaches. */
  async load(workspaceId: string, operationId: string | null, scheduleId: string | null, today: string) {
    if (!scheduleId || !operationId) return;
    const [counts, schedule, scheduleCounts] = await Promise.all([
      fetchOccurrenceScopes(workspaceId, operationId, today).catch(() => null),
      fetchSchedule(workspaceId, scheduleId).catch(() => null),
      fetchScheduleScopes(workspaceId, scheduleId, today).catch(() => null),
    ]);
    this.counts = counts;
    this.schedule = schedule;
    this.scheduleCounts = scheduleCounts;
  }

  /** Prepares the step: the first card (this occurrence alone, the least destructive) is chosen. */
  start(kind: "edit" | "delete") {
    this.kind = kind;
    this.chosen = "occurrence";
  }
}
