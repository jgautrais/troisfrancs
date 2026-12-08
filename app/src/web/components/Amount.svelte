<script lang="ts">
  import { amountView } from "../lib/amount";
  import { currentLocale } from "../lib/current-locale.svelte";

  /**
   * An amount in minor units, shown in the user's locale (DESIGN.md, "Amounts"). `large` for a
   * balance, `small` (default) for a list or a table cell. Screen readers get the spoken form. `neutral`: a transfer shown once, unsigned and in neither the income nor the expense colour.
   */
  let { value, currency, size = "small", neutral = false }: { value: number; currency: string; size?: "large" | "small"; neutral?: boolean } = $props();

  const view = $derived(amountView(value, currency, currentLocale.value, { neutral }));
</script>

<span class="amount amount-{size}" data-tone={view.tone}>
  <span aria-hidden="true">{view.text}</span>
  <span class="sr-only">{view.spoken}</span>
</span>
