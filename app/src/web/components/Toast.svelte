<script module lang="ts">
  /** Closes the toast on screen: each part of the page owns its own, and there is only ever one. */
  let closeShown: (() => void) | null = null;
</script>

<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";

  /**
   * The single toast of the page (DESIGN.md, "Toasts"): a message, an optional action and a close button.
   * A polite live region that never takes the focus. It closes itself after `duration` milliseconds;
   * the parent replaces it with `{#key}`, and a toast shown elsewhere closes it.
   */
  let { message, action, duration = 3500, onclose }: {
    message: string;
    action?: { label: string; run: () => void };
    duration?: number;
    onclose: () => void;
  } = $props();

  onMount(() => {
    closeShown?.();
    const close = () => onclose();
    closeShown = close;
    const timer = setTimeout(onclose, duration);
    return () => {
      clearTimeout(timer);
      if (closeShown === close) closeShown = null;
    };
  });
</script>

<div class="toast" role="status">
  <span class="toast-message">{message}</span>
  {#if action}
    <button type="button" class="toast-button" onclick={() => { action.run(); onclose(); }}>{action.label}</button>
  {/if}
  <button type="button" class="toast-button toast-close" aria-label={m.toast_close()} onclick={onclose}>×</button>
</div>
