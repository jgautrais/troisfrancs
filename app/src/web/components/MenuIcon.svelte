<script lang="ts">
  /** The hand-drawn mark of an entry of the workspace menu: thin stroke in the colour of the text, decorative (the entry names itself). */
  let { name }: { name: "accounts" | "operations" | "categories" | "payees" | "recurrences" | "budgets" | "workspaces" } = $props();
</script>

<svg class="menu-icon" viewBox="0 0 14 14" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true" focusable="false">
  {#if name === "accounts"}
    <rect x="1.25" y="2.75" width="11.5" height="8.5" rx="1.5" /><path d="M1.25 5.75h11.5" />
  {:else if name === "operations"}
    <path d="M1.75 3.5h10.5M1.75 7h10.5M1.75 10.5h10.5" />
  {:else if name === "categories"}
    <path d="M1.75 1.75h5.25l5.25 5.25-5.25 5.25-5.25-5.25z" /><path d="M4.6 4.6h.01" stroke-width="1.75" />
  {:else if name === "payees"}
    <circle cx="7" cy="4.5" r="2.25" /><path d="M2.5 12.25c0-2.6 1.9-4 4.5-4s4.5 1.4 4.5 4z" />
  {:else if name === "recurrences"}
    <path d="M11.5 7a4.5 4.5 0 1 1-1.4-3.25" /><path d="M10.6 1v3h-3" />
  {:else if name === "budgets"}
    <rect x="1.75" y="1.75" width="10.5" height="10.5" /><rect x="3.5" y="6.5" width="7" height="3.5" fill="currentColor" stroke="none" />
  {:else}
    <rect x="1.75" y="1.75" width="6.5" height="6.5" /><rect class="front" x="5.75" y="5.75" width="6.5" height="6.5" />
  {/if}
</svg>

<style>
  .menu-icon { flex: none; }
  /* The front square hides the corner of the one behind it. */
  .front { fill: var(--bg-card); }
</style>
