<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { OccurrenceScope } from "../lib/occurrence-scope.svelte";
  import { countText, scopeText } from "./dialog-texts";

  /** The scope step of an edit or a deletion of an occurrence: which occurrences the change reaches (DESIGN.md, "Editing an occurrence and its rule"). */
  let { label, scope, formError, text }: {
    label: string;
    scope: OccurrenceScope;
    formError: string | null;
    text: (key: string) => string;
  } = $props();
</script>

    <div class="sheet-body" data-testid="scope-step">
      <p class="sheet-wide m-0 font-semibold [overflow-wrap:anywhere]">{label}</p>
      <fieldset class="sheet-wide scope-fieldset">
        <legend class="label mb-2 p-0">{m.recur_scope_legend()}</legend>
        {#each scope.options as option (option.scope)}
          <label class="scope-card" class:scope-disabled={option.disabled}>
            <input type="radio" name="recur-scope" class="scope-radio" value={option.scope} bind:group={scope.chosen} disabled={option.disabled} />
            <span class="scope-title">{scopeText(`recur_scope_${option.scope}`)}</span>
            <span class="scope-count">{option.disabled ? m.recur_scope_count_none() : countText(option.count)}</span>
            <span class="scope-help">{scopeText(`recur_scope_${option.scope}_${scope.kind}`)}</span>
          </label>
        {/each}
      </fieldset>
      <p class="sheet-wide scope-statement" class:scope-statement-danger={scope.kind === "delete"} role="status" data-testid="scope-statement">
        {scopeText(`recur_scope_statement_${scope.kind}_${scope.chosenCount === 1 ? "one" : "many"}`, scope.chosenCount)}
      </p>
      {#if formError}<p class="sheet-wide alert alert-danger" role="alert">{text(formError)}</p>{/if}
    </div>
