<script lang="ts">
  import { formatAmount, formatAmountSpoken } from "../../shared/money";
  import { currentLocale } from "../lib/current-locale.svelte";

  /** A Budget figure (limit, consumed, remainder): neutral ink, tabular, with the spoken form for screen readers. A negative value keeps its sign. */
  let { value, currency }: { value: number; currency: string } = $props();
</script>

<span class="bamount"><span aria-hidden="true">{formatAmount(value, currentLocale.value, currency)}</span><span class="sr-only">{formatAmountSpoken(value, currentLocale.value, currency)}</span></span>

<style>
  .bamount { font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
