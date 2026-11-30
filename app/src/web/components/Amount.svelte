<script lang="ts">
  import { amountView } from "../lib/amount";
  import { currentLocale } from "../lib/current-locale.svelte";

  /**
   * An amount in minor units, shown in the user's locale (DESIGN.md, "Amounts"). `large` for a
   * balance, `small` (default) for a list or a table cell. Screen readers get the spoken form.
   */
  let { value, currency, size = "small" }: { value: number; currency: string; size?: "large" | "small" } = $props();

  const view = $derived(amountView(value, currency, currentLocale.value));
</script>

<span class="amount amount-{size}" data-tone={view.tone}>
  <span aria-hidden="true">{view.text}</span>
  <span class="sr-only">{view.spoken}</span>
</span>
