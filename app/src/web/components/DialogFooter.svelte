<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { OccurrenceScope } from "../lib/occurrence-scope.svelte";

  /** The buttons of the dialog: the scope step has its own, the form has Delete (an existing item), Cancel or the way back from the rule editor, and Save. */
  let { view, scope, busy, editing, ruleMode, hasOccurrence, submitDisabled, onback, onremove, onleave, onclose }: {
    view: "form" | "scope";
    scope: OccurrenceScope;
    busy: boolean;
    editing: boolean;
    ruleMode: boolean;
    /** The rule editor was reached from an occurrence: it goes back to it. */
    hasOccurrence: boolean;
    submitDisabled: boolean;
    onback: () => void;
    onremove: () => void;
    onleave: () => void;
    onclose: () => void;
  } = $props();
</script>

<footer class="sheet-foot">
  {#if view === "scope"}
    <button type="button" class="btn btn-secondary" onclick={onback}>{m.recur_scope_back()}</button>
    {#if scope.kind === "delete"}
      <button type="submit" class="btn btn-danger-solid" disabled={busy}>{scope.chosenCount === 1 ? m.recur_scope_delete_one() : m.recur_scope_delete_many({ count: scope.chosenCount })}</button>
    {:else}
      <button type="submit" class="btn btn-primary" disabled={busy}>{m.account_save_submit()}</button>
    {/if}
  {:else}
    {#if editing && !ruleMode}
      <button type="button" class="btn btn-danger mr-auto" onclick={onremove}>{m.operation_delete()}</button>
    {/if}
    {#if ruleMode && hasOccurrence}
      <button type="button" class="btn btn-secondary" onclick={onleave}>{m.recur_back_to_occurrence()}</button>
    {:else}
      <button type="button" class="btn btn-secondary" onclick={onclose}>{m.account_cancel()}</button>
    {/if}
    <button type="submit" class="btn btn-primary" disabled={busy || submitDisabled}>{editing ? m.account_save_submit() : m.operation_add_submit()}</button>
  {/if}
</footer>
