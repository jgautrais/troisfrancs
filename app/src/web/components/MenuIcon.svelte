<script lang="ts">
  /** The hand-drawn mark of a navigation entry (side menu, bottom bar and its sheet, Settings): thin stroke in the colour of the text, decorative (the entry names itself). */
  let { name }: { name: "accounts" | "operations" | "categories" | "payees" | "recurrences" | "budgets" | "workspaces" | "settings" | "sign-out" | "preferences" | "security" | "about" | "home" | "plus" | "menu" } = $props();
</script>

<svg class="menu-icon" viewBox="0 0 14 14" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true" focusable="false">
  {#if name === "home"}
    <path d="M1.75 6.5 7 2l5.25 4.5v5.75H1.75zM5.5 12.25v-3.5h3v3.5" />
  {:else if name === "plus"}
    <path d="M7 2v10M2 7h10" stroke-width="1.75" />
  {:else if name === "menu"}
    <path d="M2 2h4v4H2zM8 2h4v4H8zM2 8h4v4H2zM8 8h4v4H8z" />
  {:else if name === "accounts"}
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
  {:else if name === "settings" || name === "preferences"}
    <path d="M1.75 4.25h10.5M1.75 9.75h10.5" /><path d="M9 2.5v3.5M5 8v3.5" stroke-width="2" />
  {:else if name === "security"}
    <rect x="2.75" y="6.25" width="8.5" height="6" /><path d="M4.75 6V4a2.25 2.25 0 0 1 4.5 0v2" />
  {:else if name === "about"}
    <circle cx="7" cy="7" r="5.5" /><path d="M7 6.5v3.25M7 4.25h.01" stroke-width="1.75" />
  {:else if name === "sign-out"}
    <path d="M6 2.25H2.25v9.5H6M5.5 7h6.25M9.25 4.5 11.75 7l-2.5 2.5" />
  {:else}
    <rect x="1.75" y="1.75" width="6.5" height="6.5" /><rect class="front" x="5.75" y="5.75" width="6.5" height="6.5" />
  {/if}
</svg>

<style>
  .menu-icon { flex: none; }
  /* The front square hides the corner of the one behind it. */
  .front { fill: var(--mark-ground, var(--bg-card)); }
</style>
