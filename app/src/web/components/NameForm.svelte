<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { validateCategoryName } from "../lib/category-manage";

  /**
   * One name field and its button: validation (by default 1 to 50 characters, unique among `siblings`) before the call,
   * the error under the field with the focus back on it. `onsubmit` answers null, or the message key of a server error.
   */
  let { id, label, placeholder = "", submit, value = "", siblings, ownId, disabled = false, clear = false, autofocus = false, oncancel, cancelLabel, onsubmit, validate = validateCategoryName, maxlength = 80, fallbackError = "category_error_generic" }: {
    id: string;
    /** The accessible name of the field (visually hidden). */
    label: string;
    placeholder?: string;
    submit: string;
    value?: string;
    siblings: { id: string; name: string }[];
    ownId?: string;
    disabled?: boolean;
    /** Empties the field after a success (a creation form). */
    clear?: boolean;
    autofocus?: boolean;
    oncancel?: () => void;
    cancelLabel?: string;
    onsubmit: (name: string) => Promise<string | null>;
    /** The rules of the name, as a message key or null: categories by default; accounts and payees bring their own. */
    validate?: (name: string, siblings: { id: string; name: string }[], ownId?: string) => string | null;
    maxlength?: number;
    /** The message key shown when the call itself fails. */
    fallbackError?: string;
  } = $props();

  const text = (key: string) => (m as unknown as Record<string, () => string>)[key]();

  let name = $state("");
  let error = $state<string | null>(null);
  let busy = $state(false);
  let input = $state<HTMLInputElement>();

  onMount(() => {
    name = value;
    if (autofocus) {
      input?.focus();
      input?.select();
    }
  });

  export const focus = () => input?.focus();

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    error = validate(name, siblings, ownId);
    if (!error) {
      busy = true;
      try {
        error = await onsubmit(name.trim());
      } catch {
        error = fallbackError;
      } finally {
        busy = false;
      }
      if (!error && clear) name = "";
    }
    if (error) input?.focus();
  }
</script>

<form class="name-form" onsubmit={save} novalidate>
  <div class="name-row">
    <label class="sr-only" for={id}>{label}</label>
    <input {id} bind:this={input} bind:value={name} class="input" type="text" {maxlength} autocomplete="off" {placeholder}
      data-invalid={error ? "true" : undefined} aria-invalid={error ? "true" : undefined} aria-describedby={error ? `${id}-error` : undefined}
      oninput={() => (error = null)} />
    <button type="submit" class="btn btn-primary" disabled={disabled || busy}>{submit}</button>
    {#if oncancel}<button type="button" class="btn btn-secondary" onclick={oncancel}>{cancelLabel}</button>{/if}
  </div>
  {#if error}<p id="{id}-error" class="error" role="alert">{text(error)}</p>{/if}
</form>

<style>
  .name-form { min-width: 0; }
  .name-row { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .name-row .input { flex: 1 1 10rem; min-width: 0; }
  .error { margin: var(--space-1) 0 0; font-size: var(--text-sm); color: var(--alert-danger); }
  .input[data-invalid="true"] { border-color: var(--alert-danger); }
</style>
