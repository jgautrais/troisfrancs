<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { deleteBody, type Level } from "../lib/category-manage";

  /**
   * The confirmation of a deletion: it announces how many operations are touched and what happens to them.
   * No name to retype. "Cancel" has the focus. `onconfirm` runs the deletion; the page closes the dialog.
   */
  let { level, name, operations, subcategories = 0, budgets = [], onconfirm, onclose }: {
    level: Level;
    name: string;
    operations: number;
    subcategories?: number;
    /** The Budgets that go with it, each as "Groceries (€500.00/month)": they are listed in a warning. */
    budgets?: string[];
    onconfirm: () => Promise<string | null>;
    onclose: () => void;
  } = $props();

  const text = (key: string, params?: Record<string, number | string>) =>
    (m as unknown as Record<string, (p?: Record<string, number | string>) => string>)[key](params);

  let dialog: HTMLDialogElement;
  let busy = $state(false);
  let error = $state<string | null>(null);
  const parts = $derived(deleteBody(level, operations, subcategories));

  onMount(() => dialog.showModal());

  async function confirm() {
    if (busy) return;
    busy = true;
    try {
      error = await onconfirm();
    } catch {
      error = "category_error_generic";
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="dialog confirm" aria-labelledby="category-delete-title" aria-describedby="category-delete-body{budgets.length > 0 ? ' category-delete-budgets' : ''}" {onclose}>
  <h2 id="category-delete-title" class="text-xl">{text(`${level}_delete_title`, { name })}</h2>
  <p id="category-delete-body" class="mt-4">{#each parts as part, i (part.key)}{i > 0 ? " " : ""}{text(part.key, part.params)}{/each}</p>
  {#if budgets.length > 0}
    <p id="category-delete-budgets" class="alert alert-danger mt-4" data-testid="category-delete-budgets">{text(`${level}_delete_budgets_${budgets.length === 1 ? "one" : "many"}`, { count: budgets.length, list: budgets.join(", ") })}</p>
  {/if}
  {#if error}<p role="alert" class="alert alert-danger mt-4">{text(error)}</p>{/if}
  <div class="mt-6 flex flex-wrap justify-end gap-3">
    <!-- svelte-ignore a11y_autofocus -- the safe default of a destructive dialog -->
    <button type="button" class="btn btn-secondary" autofocus onclick={() => dialog.close()}>{m.category_delete_cancel()}</button>
    <button type="button" class="btn btn-danger" disabled={busy} onclick={confirm}>{m.category_delete_confirm()}</button>
  </div>
</dialog>

<style>
  .confirm { width: min(28rem, calc(100vw - 2rem)); }
</style>
