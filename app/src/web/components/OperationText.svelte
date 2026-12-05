<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { Thread } from "../lib/operation-form";

  /**
   * What the description button of a row says (DESIGN.md, "Payee in a row"): "Payee · description" on one line, the payee
   * alone when there is no description, the description alone when there is no payee. The button carries class `thread`
   * when the payee is there; the visually hidden prefix tells a screen reader what it reads.
   */
  let { thread }: { thread: Thread } = $props();
</script>

{#if thread.payee}<span class="sr-only">{m.payee_sr_prefix()}</span><span class="thread-p" data-solo={thread.description ? undefined : ""}>{thread.payee}</span>{#if thread.description}<span class="thread-sep" aria-hidden="true">·</span><span class="thread-d">{thread.description}</span>{/if}{:else}{thread.description}{/if}
