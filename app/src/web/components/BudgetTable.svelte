<script lang="ts">
  import type { Snippet } from "svelte";

  /**
   * The list of the Budget rows (DESIGN.md, "Budgets page"), shared by the Budgets page and the home page. Its width, not the
   * window's, decides the layout of the `BudgetRow`s.
   */
  let { label, children }: { label: string; children: Snippet } = $props();
</script>

<div class="btbl">
  <ul class="btable" aria-label={label}>
    {@render children()}
  </ul>
</div>

<style>
  /* The layout follows the width of the table, not of the window: the table sits in a full-width panel on the Budgets page and in a half-width one on the home page. */
  .btbl { min-width: 0; container-type: inline-size; }
  .btable { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--line-strong); }
</style>
