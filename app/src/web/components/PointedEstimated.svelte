<script lang="ts">
  import { m } from "../paraglide/messages";
  import PointingBox from "./PointingBox.svelte";

  /** The "Pointée" box (not for a rule) and the "Estimated" box with its hint; `repeating` words the second for a rule. */
  let { cleared, estimated = $bindable(), showPointed, repeating, onpointed }: {
    cleared: boolean;
    estimated: boolean;
    showPointed: boolean;
    repeating: boolean;
    onpointed: (next: boolean) => void;
  } = $props();
</script>

{#if showPointed}
<label class="sheet-wide pointed-field">
  <PointingBox checked={cleared} label={m.operation_field_cleared()} onchange={onpointed} />
  <span class="text-ink">{m.operation_field_cleared()}</span>
</label>
{/if}

<div class="sheet-wide flex flex-col">
  <label class="pointed-field">
    <span class="pointing-cell"><input type="checkbox" class="pointing-box" data-testid="operation-estimated" aria-describedby="operation-estimated-hint" bind:checked={estimated} /></span>
    <span class="text-ink">{repeating ? m.recur_estimated_label() : m.operation_field_estimated()}</span>
  </label>
  <p id="operation-estimated-hint" class="m-0 pl-[3.25rem] text-sm text-ink-muted">{repeating ? m.recur_estimated_hint() : cleared && estimated ? m.operation_estimated_hint_cleared() : m.operation_estimated_hint()}</p>
</div>
