<script lang="ts">
  import { m } from "../paraglide/messages";
  import { amountView } from "../lib/amount";
  import { currentLocale } from "../lib/current-locale.svelte";

  /**
   * An amount in minor units, shown in the user's locale (DESIGN.md, "Amounts"). `size`: `large` for the
   * figures of a header, `small` (default) for a list or a table cell. Screen readers get the spoken form.
   * `kind`: what the figure is, which decides how it is coloured. A `flow` (default: a transaction, a net) takes the colour of its
   * sign; a `balance` below zero also takes more weight, estimated or not; a `day-total` stays grey.
   * `neutral`: a transfer shown once, unsigned and in neither the income nor the expense colour.
   * `estimated`: the amount is approximate (italic, the estimated colour, "estimated" for screen readers).
   * `budget`: the amount is the remainder of a Budget (the estimated look, "budget remaining" for screen readers).
   * `approximate`: a total that includes an estimated amount (a "≈" before it, "about" for screen readers).
   */
  let { value, currency, size = "small", kind = "flow", neutral = false, estimated = false, approximate = false, budget = false }: { value: number; currency: string; size?: "large" | "small"; kind?: "flow" | "balance" | "day-total"; neutral?: boolean; estimated?: boolean; approximate?: boolean; budget?: boolean } = $props();

  const view = $derived(amountView(value, currency, currentLocale.value, { neutral }));
  const marked = $derived(estimated || approximate || budget);
</script>

<span class="amount amount-{size}" data-tone={view.tone} data-kind={kind} data-estimated={marked ? "" : undefined}>
  <span aria-hidden="true">{approximate ? "≈ " : ""}{view.text}</span>
  <span class="sr-only">{approximate ? `${m.amount_approx_sr()} ` : ""}{view.spoken}{estimated ? m.amount_estimated_sr() : ""}{budget ? m.amount_budget_sr() : ""}</span>
</span>
