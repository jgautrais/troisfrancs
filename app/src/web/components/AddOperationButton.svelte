<script lang="ts">
  import { m } from "../paraglide/messages";
  import { requestAdd } from "../lib/app-events";

  /**
   * The "Add" button of a page header, with the hint of its `n` shortcut (`GlobalAdd` handles both).
   * With `floating` (the `addButton` preference), a square button fixed at the bottom right replaces it on a phone;
   * the stylesheet picks which of the two shows (760px, no open dialog).
   */
  let { floating = false }: { floating?: boolean } = $props();

  const onclick = (event: MouseEvent) => requestAdd(event.currentTarget as HTMLElement);
</script>

<button type="button" class="btn btn-primary ml-auto gap-3" class:add-header={floating} {onclick}>{m.operation_add()} <kbd class="kbd" aria-hidden="true">n</kbd></button>
{#if floating}
  <button type="button" class="fab btn-primary" aria-label={m.operation_add_floating()} {onclick}>
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
  </button>
{/if}
