<script lang="ts">
  import { untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { currencyDigits } from "../../shared/money";
  import {
    applyInput,
    clearEntry,
    entryFromFieldText,
    entryFromMinor,
    entryText,
    entryToMinor,
    toggleSign,
    type EntryError,
    type Step,
  } from "../lib/amount-entry";
  import { currentLocale } from "../lib/current-locale.svelte";

  /**
   * Cash-register entry of an amount (DESIGN.md, "Amounts"): digits enter from the right, the sign
   * is a big + / − button. `value` is minor units (an integer) or null for an empty field, which is
   * invalid; the caller prefills 0 when it wants zero. The currency can change at any time: the
   * integer stays, only the decimal mark moves. Leaving the field empty is never an error by itself:
   * the form says so on submit by setting `showEmpty`, and the message goes away at the first digit.
   *
   * `unsigned` is for an amount that is always above zero and neither income nor expense (a transfer): no
   * sign button, no sign label, the digits in the neutral ink colour. The caller passes a positive value.
   *
   * `unit` replaces the currency code written at the end of the box ("EUR/month" for a Budget); the digits still follow `currency`.
   *
   * Every key is cancelled in `beforeinput` and applied to the amount, then the field is redrawn
   * from the amount. The selection is never read or written to decide anything, so a digit can
   * never replace what was typed.
   */
  let { id, label, value = $bindable(null), currency, negative = false, unsigned = false, showEmpty = false, unit }: { id: string; label: string; value: number | null; currency: string; negative?: boolean; unsigned?: boolean; showEmpty?: boolean; unit?: string } = $props();

  let entry = $state(startEntry());

  /** An empty field starts with the sign asked for (a new expense starts negative). */
  function startEntry() {
    const start = entryFromMinor(untrack(() => value));
    return start.magnitude === null ? { ...start, negative: !untrack(() => unsigned) && untrack(() => negative) } : start;
  }
  let error = $state<EntryError | null>(null);
  const invalid = $derived(error !== null || (showEmpty && entry.magnitude === null));
  let input: HTMLInputElement;

  // The caller may change the value from outside (prefill, reset).
  $effect(() => {
    if (entryToMinor(untrack(() => entry)) !== value) entry = entryFromMinor(value);
  });

  const text = $derived(entryText(entry, currentLocale.value, currency));
  const tone = $derived(!entry.magnitude ? "zero" : unsigned ? "neutral" : entry.negative ? "neg" : "pos");
  const errorText = $derived.by(() => {
    switch (error) {
      case null:
        return showEmpty && entry.magnitude === null ? m.amount_error_empty() : "";
      case "out-of-range":
        return m.amount_error_out_of_range();
      case "too-many-decimals": {
        const count = currencyDigits(currency);
        return count === 0 ? m.amount_error_no_decimals() : m.amount_error_decimals({ count });
      }
      default:
        return m.amount_error_invalid();
    }
  });

  function apply(step: Step) {
    entry = step.entry;
    error = step.error;
    value = entryToMinor(entry);
  }

  function onbeforeinput(e: InputEvent) {
    if (e.inputType.startsWith("history")) return e.preventDefault();
    const data = e.data ?? e.dataTransfer?.getData("text") ?? null;
    if (e.cancelable) e.preventDefault();
    apply(applyInput(entry, { inputType: e.inputType, data }, { locale: currentLocale.value, currency }));
  }

  // Fallback for a keyboard whose event could not be cancelled: rebuild from the digits it left.
  function oninput() {
    if (input.value === text) return;
    apply(entryFromFieldText(entry, input.value));
    input.value = entryText(entry, currentLocale.value, currency);
  }

  function toggle() {
    apply({ entry: toggleSign(entry), error: null });
    input.focus();
  }

  function clear() {
    apply({ entry: clearEntry(), error: null });
    input.focus();
  }

</script>

<div class="amount-input">
  <label class="label" for={id}>{label}</label>
  <div class="amount-box" data-tone={tone} data-invalid={invalid ? "true" : "false"}>
    {#if !unsigned}
      <button type="button" class="amount-sign" aria-pressed={entry.negative} aria-label={m.amount_sign_button()} onclick={toggle}>
        {entry.negative ? "−" : "+"}
      </button>
    {/if}
    <input
      {id}
      bind:this={input}
      class="amount-field"
      type="text"
      inputmode="numeric"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      enterkeyhint="done"
      value={text}
      placeholder={entryText(entryFromMinor(0), currentLocale.value, currency)}
      aria-describedby="{id}-help {id}-error"
      aria-invalid={invalid ? "true" : undefined}
      {onbeforeinput}
      {oninput}
    />
    <button type="button" class="amount-clear" aria-label={m.amount_clear()} onclick={clear}>C</button>
    <span class="amount-currency" aria-hidden="true">{unit ?? currency}</span>
  </div>
  {#if !unsigned}
    <p class="amount-tag-row"><span class="amount-tag" data-negative={entry.negative}>{entry.negative ? m.amount_sign_negative() : m.amount_sign_positive()}</span></p>
  {/if}
  <p id="{id}-help" class="m-0 text-sm text-ink-muted">{m.amount_hint()}</p>
  <p id="{id}-error" class="m-0 text-sm text-danger" role="alert">{errorText}</p>
</div>
