<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { Thread } from "../lib/operation-form";
  import RecurMark from "./RecurMark.svelte";

  /**
   * What the description button of a row says (DESIGN.md, "Payee in a row"): "Payee · description" on one line, the payee
   * alone when there is no description, the description alone when there is no payee. The button carries class `thread`
   * when the payee is there; the visually hidden prefix tells a screen reader what it reads. An occurrence of a
   * recurrence (`recurring`) ends with the "↻" icon and the spoken ", recurrence" (", exception" when detached).
   */
  let { thread, recurring = null }: { thread: Thread; recurring?: { exception: boolean } | null } = $props();
</script>

{#if thread.payee}<span class="sr-only">{m.payee_sr_prefix()}</span><span class="thread-p" data-solo={thread.description ? undefined : ""}>{thread.payee}</span>{#if thread.description}<span class="thread-sep" aria-hidden="true">·</span><span class="thread-d">{thread.description}</span>{/if}{:else}{thread.description}{/if}{#if recurring}<RecurMark exception={recurring.exception} />{/if}
