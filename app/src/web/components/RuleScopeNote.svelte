<script lang="ts">
  import { m } from "../paraglide/messages";
  import { formatDayShort } from "../lib/day-format";
  import type { Locale } from "../lib/format";

  /** What saving the rule changes: the upcoming occurrences it reaches, the exceptions it detaches. */
  let { upcoming, settled, locale }: {
    upcoming: { from: string; count: number; exceptions: number } | null;
    settled: boolean;
    locale: Locale;
  } = $props();
</script>

  <div class="sheet-wide repeat-note" data-testid="rule-scope-note">
    <p class="m-0 font-semibold">{m.recur_scope_note_title()}</p>
    {#if upcoming}<p class="m-0">{upcoming.count === 1 ? m.recur_scope_note_count_one({ date: formatDayShort(upcoming.from, locale) }) : m.recur_scope_note_count_many({ count: upcoming.count, date: formatDayShort(upcoming.from, locale) })}</p>{/if}
    <p class="m-0 text-ink-muted">{m.recur_scope_note_help()}</p>
    {#if upcoming && upcoming.exceptions > 0}<p class="m-0 text-ink-muted">{upcoming.exceptions === 1 ? m.recur_scope_note_detach_one() : m.recur_scope_note_detach_many({ count: upcoming.exceptions })}</p>{/if}
    {#if settled}<p class="m-0 text-ink-muted">{m.recur_scope_note_settled()}</p>{/if}
  </div>
