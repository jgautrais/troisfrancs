<script lang="ts">
  /**
   * The illustration of an empty state (DESIGN.md, "Empty states"): the mark of the workspace menu (`MenuIcon`) redrawn on
   * whole pixels in a 48px square, 2px strokes, decorative. Crossing strokes share one path: the colour is translucent.
   */
  let { name }: { name: "accounts" | "categories" | "payees" | "recurrences" | "budgets" } = $props();
</script>

<svg class="empty-mark" data-mark={name} viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true" focusable="false">
  {#if name === "accounts"}
    <path d="M11 11h26a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H11a4 4 0 0 1-4-4V15a4 4 0 0 1 4-4zM8 20h32" />
  {:else if name === "categories"}
    <path d="M8 8h16l16 16-16 16L8 24z" /><rect x="14" y="14" width="5" height="5" fill="currentColor" stroke="none" />
  {:else if name === "payees"}
    <circle cx="24" cy="17" r="7" /><path d="M10 40c0-8 6-12 14-12s14 4 14 12z" />
  {:else if name === "recurrences"}
    <path d="M38 24a14 14 0 1 1-4.1-9.9M35 6v9h-9" />
  {:else}
    <rect x="8" y="8" width="32" height="32" /><rect x="13" y="22" width="22" height="11" fill="currentColor" stroke="none" />
  {/if}
</svg>

<style>
  .empty-mark { flex: none; color: var(--ink-faint); }
</style>
