<script lang="ts">
  import type { Snippet } from "svelte";
  import { m } from "../paraglide/messages";

  /**
   * The table of the Budget rows (DESIGN.md, "Budgets page"), shared by the Budgets page and the home page: the column headings
   * (wide screens only) and the list of `BudgetRow`s. It owns the column grid, which the rows read as `--budget-cols`.
   * `head` is off for a second list under the same headings.
   */
  let { label, head = true, children }: { label: string; head?: boolean; children: Snippet } = $props();
</script>

<div class="btbl">
  {#if head}
    <div class="brow-head" aria-hidden="true">
      <span class="h-name">{m.budget_col_category()}</span>
      <span>{m.budget_col_period()}</span>
      <span class="r">{m.budget_col_limit()}</span>
      <span class="r">{m.budget_col_spent()}</span>
      <span></span>
      <span class="r">{m.budget_col_remaining()}</span>
    </div>
  {/if}
  <ul class="btable" aria-label={label}>
    {@render children()}
  </ul>
</div>

<style>
  .btbl { --budget-cols: minmax(10rem, 1.7fr) 11rem 8.5rem 6.5rem 8rem 7rem; min-width: 0; }
  .btable { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--line-strong); }
  .brow-head { display: grid; grid-template-columns: var(--budget-cols); align-items: center; column-gap: var(--space-3); min-height: 2.25rem; padding: var(--space-1) var(--space-2); font: var(--weight-medium) var(--text-xs) var(--font-mono); letter-spacing: var(--tracking-label); text-transform: uppercase; color: var(--ink-muted); background: var(--bg-sunken); border-bottom: 1px solid var(--line); }
  .h-name { padding-left: 1.5rem; }
  .r { text-align: right; }
  /* Same breakpoint as the rows of `BudgetRow`, which stack their cells there. */
  @media (max-width: 62rem) {
    .brow-head { display: none; }
  }
</style>
