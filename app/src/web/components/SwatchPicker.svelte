<script lang="ts">
  import { m } from "../paraglide/messages";
  import { SWATCH_KEYS } from "../lib/workspace-form";
  import { swatchColor } from "../lib/workspace-menu";

  /** Eight named radio buttons; the arrow keys move the choice, as for any radio group. */
  let { name, legend, value, onchoose }: { name: string; legend: string; value: string; onchoose: (key: string) => void } = $props();

  const label = (key: string) => (m as unknown as Record<string, () => string>)[`swatch_${key}`]();
</script>

<fieldset class="m-0 min-w-0 border-0 p-0" role="radiogroup" aria-label={legend}>
  <legend class="label mb-2 p-0">{legend}</legend>
  <div class="flex flex-wrap gap-2">
    {#each SWATCH_KEYS as key (key)}
      <label class="swatch-option">
        <input type="radio" {name} value={key} checked={value === key} onchange={() => onchoose(key)} class="sr-only" />
        <span class="dot" style:background-color={swatchColor(key)} aria-hidden="true"></span>
        <span>{label(key)}</span>
      </label>
    {/each}
  </div>
</fieldset>
