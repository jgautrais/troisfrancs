<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { OccurrenceScope } from "../lib/occurrence-scope.svelte";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { ruleSentence } from "../lib/recurrence-form";
  import { ruleFieldsOfSchedule, ruleSentenceStart } from "../lib/recurrence-scope";
  import { recurrencesPath } from "../lib/routes";
  import { ruleTexts } from "./rule-texts";

  /** The rule an occurrence belongs to: its sentence, what is left to come, the way to edit it. */
  let { asTransfer, scope, exception, workspaceId, onedit }: {
    asTransfer: boolean;
    scope: OccurrenceScope;
    exception: boolean;
    workspaceId: string;
    onedit: () => void;
  } = $props();

  const { schedule, scheduleCounts, upcoming } = $derived(scope);
  const bannerSentence = $derived(schedule ? ruleSentence(ruleFieldsOfSchedule(schedule), ruleSentenceStart(schedule), ruleTexts(currentLocale.value)) : "");
  const upcomingCount = $derived(scope.upcomingCount);
</script>

  <div class="sheet-wide repeat-part" data-testid="repeat-part-of">
    <span class="repeat-part-head">
      <svg class="recur-icon-start" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" aria-hidden="true"><path d="M11.5 7a4.5 4.5 0 1 1-1.4-3.25" /><path d="M10.6 1v3h-3" /></svg>
      <span class="font-semibold">{asTransfer ? m.recur_part_of_transfer() : m.recur_part_of()}</span>
    </span>
    {#if schedule}
      <p class="repeat-rule" data-testid="repeat-part-sentence">{bannerSentence}{#if scheduleCounts}{" "}<span class="repeat-upcoming">{upcomingCount === 1 ? m.recur_banner_upcoming_one() : m.recur_banner_upcoming_many({ count: upcomingCount })}</span>{/if}</p>
    {/if}
    {#if exception}<span class="text-sm text-ink-muted">{m.recur_exception_note()}</span>{/if}
    {#if schedule && scheduleCounts}
      {#if upcoming}
        <div class="repeat-actions">
          <button type="button" class="btn btn-secondary" data-testid="edit-rule" onclick={onedit}>{m.recur_edit_rule()}</button>
          <a class="repeat-all" data-testid="see-all-recurrences" href={recurrencesPath(workspaceId)}>{m.recur_see_all()}</a>
        </div>
      {:else}
        <span class="text-sm text-ink-muted">{m.recur_rule_ended()}</span>
        <div class="repeat-actions"><a class="repeat-all" data-testid="see-all-recurrences" href={recurrencesPath(workspaceId)}>{m.recur_see_all()}</a></div>
      {/if}
    {/if}
  </div>
