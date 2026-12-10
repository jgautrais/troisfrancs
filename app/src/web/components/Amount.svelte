<script lang="ts">
  import { m } from "../paraglide/messages";
  import { amountView } from "../lib/amount";
  import { currentLocale } from "../lib/current-locale.svelte";

  /**
   * An amount in minor units, shown in the user's locale (DESIGN.md, "Amounts"). `large` for a
   * balance, `small` (default) for a list or a table cell. Screen readers get the spoken form. `neutral`: a transfer shown once, unsigned and in neither the income nor the expense colour.
   * `estimated`: the amount is approximate (italic, the estimated colour, "estimated" for screen readers).
   * `approximate`: a total that includes an estimated amount (a "≈" before it, "about" for screen readers).
   */
  let { value, currency, size = "small", neutral = false, estimated = false, approximate = false }: { value: number; currency: string; size?: "large" | "small"; neutral?: boolean; estimated?: boolean; approximate?: boolean } = $props();

  const view = $derived(amountView(value, currency, currentLocale.value, { neutral }));
  const marked = $derived(estimated || approximate);
</script>

<span class="amount amount-{size}" data-tone={view.tone} data-estimated={marked ? "" : undefined}>
  <span aria-hidden="true">{approximate ? "≈ " : ""}{view.text}</span>
  <span class="sr-only">{approximate ? `${m.amount_approx_sr()} ` : ""}{view.spoken}{estimated ? m.amount_estimated_sr() : ""}</span>
</span>
