<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { m } from "../paraglide/messages";

  /**
   * A sheet of the bottom bar: a modal dialog rising from the bottom edge. The close button, the backdrop, Escape and a
   * choice (a link followed, or `close`) close it; `onclose` is told whichever it was.
   */
  let { label, onclose, children }: { label: string; onclose: () => void; children: Snippet<[() => void]> } = $props();
  let dialog: HTMLDialogElement;
  const close = () => dialog.close();

  onMount(() => dialog.showModal());

  function onclick(event: MouseEvent) {
    // On the dialog itself only the backdrop is left. A link followed closes too: a page restored by "back" has no sheet.
    if (event.target === dialog || (event.target as Element).closest("a")) close();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} aria-label={label} {onclose} {onclick}>
  <div class="head">
    <span class="label">{label}</span>
    <button type="button" class="sheet-close" aria-label={m.workspace_close()} onclick={close}>×</button>
  </div>
  <div class="body">{@render children(close)}</div>
</dialog>

<style>
  dialog { width: min(34rem, 100vw); max-width: 100vw; max-height: 85dvh; margin: auto auto 0; padding: 0; color: var(--ink-body); background: var(--bg-card); border: 1px solid var(--ink); border-bottom: 0; border-radius: var(--radius-card) var(--radius-card) 0 0; }
  dialog[open] { display: flex; flex-direction: column; }
  dialog::backdrop { background: var(--overlay); }
  .head { display: flex; flex: none; align-items: center; justify-content: space-between; gap: var(--space-3); padding: 0 env(safe-area-inset-right, 0px) 0 calc(var(--space-4) + env(safe-area-inset-left, 0px)); border-bottom: 1px solid var(--line-strong); }
  .body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px); }
</style>
