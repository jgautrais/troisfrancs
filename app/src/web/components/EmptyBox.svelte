<script lang="ts">
  import type { Snippet } from "svelte";
  import EmptyMark from "./EmptyMark.svelte";

  /**
   * The boxed empty state of a panel of the home page (DESIGN.md, "Empty states"): the illustration beside the title and what
   * follows it, above them when the box is narrow.
   */
  let { mark, title, children }: { mark: "accounts" | "budgets"; title: string; children: Snippet } = $props();
</script>

<div class="box border border-line-strong bg-band p-6 rounded-field">
  <div class="row">
    <EmptyMark name={mark} />
    <div class="body">
      <h3 class="title">{title}</h3>
      {@render children()}
    </div>
  </div>
</div>

<style>
  .box { container-type: inline-size; color: var(--ink-muted); }
  .row { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-4); }
  .body { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-4); min-width: 0; }
  .body :global(p) { margin: 0; text-wrap: pretty; }
  .title { margin: 0; font-size: var(--text-lg); font-weight: var(--weight-medium); color: var(--ink); }
  /* The ink of the illustration sits inside its 48px square: pulled back to the edge of the text. */
  .row > :global(.empty-mark) { margin: -6px 0 0 -6px; }
  @container (min-width: 24rem) {
    .row { flex-direction: row; }
    /* The top of the ink meets the top of the capitals of the title. */
    .row > :global(.empty-mark[data-mark="accounts"]) { margin-top: -5px; }
    .row > :global(.empty-mark[data-mark="budgets"]) { margin-top: -2px; }
  }
</style>
