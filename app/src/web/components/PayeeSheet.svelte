<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { opsKey, validatePayeeName, cleanPayeeName, type PayeeNode } from "../lib/payee-manage";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { operationsFilterHref } from "../lib/operations-link";

  /**
   * The edit sheet of one payee: its name and operation count, a field to rename it, and the way to delete it.
   * `onsave` answers null, or the message key of a server error. The page closes the sheet after a save or a deletion.
   */
  let { workspaceId, payee, others, onsave, ondelete, onclose }: {
    workspaceId: string;
    payee: PayeeNode;
    /** The other payees, for the uniqueness of the name. */
    others: { id: string; name: string }[];
    onsave: (name: string) => Promise<string | null>;
    ondelete: (opener: HTMLElement) => void;
    onclose: () => void;
  } = $props();

  const text = (key: string) => (m as unknown as Record<string, () => string>)[key]();
  const opsLabel = (count: number) =>
    (m as unknown as Record<string, (p: { count: number }) => string>)[opsKey(count, currentLocale.value)]({ count });

  let dialog: HTMLDialogElement;
  let input = $state<HTMLInputElement>();
  let name = $state("");
  let error = $state<string | null>(null);
  let busy = $state(false);

  onMount(() => {
    name = payee.name;
    dialog.showModal();
    input?.focus();
    input?.select();
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    error = validatePayeeName(name, others, payee.id);
    if (!error) {
      busy = true;
      try {
        error = await onsave(cleanPayeeName(name));
      } catch {
        error = "payee_error_generic";
      } finally {
        busy = false;
      }
    }
    if (error) input?.focus();
  }

  /** A click on the backdrop lands on the dialog element itself, not on its content. */
  const onbackdrop = (event: MouseEvent) => {
    if (event.target === dialog) dialog.close();
  };
</script>

<dialog bind:this={dialog} class="sheet" aria-labelledby="payee-sheet-title" {onclose} onclick={onbackdrop}>
  <form class="sheet-form" onsubmit={save} novalidate>
    <div class="sheet-head">
      <h2 id="payee-sheet-title" class="m-0 min-w-0 text-xl name">{payee.name}</h2>
      <button type="button" class="sheet-close" aria-label={m.payee_sheet_close()} onclick={() => dialog.close()}>×</button>
    </div>
    <div class="sheet-body">
      <p class="sheet-wide ops">
        {#if payee.operationCount > 0}
          <!-- A plain click leaves the page for the list, so the sheet closes first, without asking about a rename in progress. -->
          <a class="ops-link" href={operationsFilterHref(workspaceId, { payee: payee.id })} onclick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) dialog.close(); }}>{opsLabel(payee.operationCount)}</a>
        {:else}
          {opsLabel(payee.operationCount)}
        {/if}
      </p>
      <div class="sheet-wide field">
        <label class="label" for="payee-rename">{m.payee_rename_label()}</label>
        <input id="payee-rename" bind:this={input} bind:value={name} class="input" type="text" autocomplete="off"
          data-invalid={error ? "true" : undefined} aria-invalid={error ? "true" : undefined} aria-describedby={error ? "payee-rename-error" : undefined}
          oninput={() => (error = null)} />
        {#if error}<p id="payee-rename-error" class="error" role="alert">{text(error)}</p>{/if}
      </div>
    </div>
    <div class="sheet-foot">
      <button type="button" class="btn btn-danger delete" onclick={(e) => ondelete(e.currentTarget)}>{m.payee_delete_button()}</button>
      <button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>{m.payee_cancel()}</button>
      <button type="submit" class="btn btn-primary" disabled={busy}>{m.payee_save()}</button>
    </div>
  </form>
</dialog>

<style>
  .name { overflow-wrap: anywhere; }
  .ops { margin: 0; font-family: var(--font-mono); font-size: var(--text-sm); color: var(--ink-muted); }
  .field { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
  .ops-link { color: var(--ink); text-decoration: underline; text-underline-offset: 2px; }
  .ops-link:hover { background: var(--bg-active); }
  .ops-link:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .error { margin: 0; font-size: var(--text-sm); color: var(--alert-danger); }
  .delete { margin-right: auto; }
  .input { font-size: max(1rem, var(--text-sm)); }
</style>
