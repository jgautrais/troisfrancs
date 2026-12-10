<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { Thread } from "../lib/operation-form";

  /**
   * What the description button of a row says (DESIGN.md, "Payee in a row"): "Payee · description" on one line, the payee
   * alone when there is no description, the description alone when there is no payee. The button carries class `thread`
   * when the payee is there; the visually hidden prefix tells a screen reader what it reads. An occurrence of a
   * recurrence (`recurring`) ends with the "↻" icon and the spoken ", recurrence" (", exception" when detached).
   */
  let { thread, recurring = null }: { thread: Thread; recurring?: { exception: boolean } | null } = $props();
</script>

{#if thread.payee}<span class="sr-only">{m.payee_sr_prefix()}</span><span class="thread-p" data-solo={thread.description ? undefined : ""}>{thread.payee}</span>{#if thread.description}<span class="thread-sep" aria-hidden="true">·</span><span class="thread-d">{thread.description}</span>{/if}{:else}{thread.description}{/if}{#if recurring}<svg class="recur-icon" data-testid="recur-icon" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" aria-hidden="true"><path d="M11.5 7a4.5 4.5 0 1 1-1.4-3.25" /><path d="M10.6 1v3h-3" /></svg><span class="sr-only">{m.recur_row_sr()}{recurring.exception ? m.recur_row_exception_sr() : ""}</span>{/if}
