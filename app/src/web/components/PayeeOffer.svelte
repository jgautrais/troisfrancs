<script lang="ts">
  import { tick } from "svelte";
  import { m } from "../paraglide/messages";
  import type { Answer, OfferState } from "../lib/payee-offer";
  import { offerText } from "./dialog-texts";

  /**
   * Under the category of a new transaction or recurrence: the offer to make it the default of the payee, then the answer
   * given, which waits for the save (DESIGN.md, "Operation dialog"). The category field announces both.
   */
  let { current, disabled, onanswer }: {
    current: OfferState | null;
    /** While the form is being saved, the answer can no longer change. */
    disabled: boolean;
    /** Null takes the answer back. */
    onanswer: (answer: Answer | null) => void;
  } = $props();

  let root = $state<HTMLElement>();
  let accept = $state<HTMLButtonElement>();
  let change = $state<HTMLButtonElement>();

  // It appears under what the person just chose, possibly below the visible part of the sheet: once the focus has gone
  // back to the field, bring it into view.
  $effect(() => {
    const shown = root;
    if (shown) requestAnimationFrame(() => shown.scrollIntoView({ block: "nearest" }));
  });

  /** The button that was clicked goes away: the focus moves to the one that takes its place. */
  async function answer(next: Answer | null) {
    onanswer(next);
    await tick();
    (next ? change : accept)?.focus();
  }
</script>

{#if current}
  {@const offer = current.offer}
  <div bind:this={root} class="flex min-w-0 flex-col [overflow-wrap:anywhere]" data-testid="payee-offer">
    {#if current.kind === "offer"}
      <button bind:this={accept} type="button" {disabled} class="btn btn-secondary min-w-0 text-sm" onclick={() => answer({ kind: "accepted", offer })}>{offerText(current)}</button>
      <button type="button" {disabled} class="btn min-w-0 self-end px-0 text-sm text-ink-muted underline" aria-label={m.payee_offer_mute_label({ payee: offer.payee })}
        onclick={() => answer({ kind: "muted", offer })}>{m.payee_offer_mute()}</button>
    {:else}
      <p class="note-banner flex min-h-11 min-w-0 items-center justify-center text-center">{offerText(current)}</p>
      <button bind:this={change} type="button" {disabled} class="btn min-w-0 self-end px-0 text-sm text-ink-muted underline" aria-label={m.payee_offer_change_label({ payee: offer.payee })}
        onclick={() => answer(null)}>{m.payee_offer_change()}</button>
    {/if}
  </div>
{/if}
