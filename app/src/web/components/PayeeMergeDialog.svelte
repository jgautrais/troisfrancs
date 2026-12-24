<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { opsKey, schedulesKey, type PayeeNode } from "../lib/payee-manage";
  import PayeePicker from "./PayeePicker.svelte";

  /**
   * The merge of a payee into another: the choice of the one to keep among `others`, then what will move and that it is
   * final. `onconfirm` runs the merge and answers null, or the message key of an error; the page closes the dialog.
   */
  let { workspaceId, payee, others, onconfirm, onclose }: {
    workspaceId: string;
    payee: PayeeNode;
    others: PayeeNode[];
    onconfirm: (into: string) => Promise<string | null>;
    onclose: () => void;
  } = $props();

  const text = (key: string, params?: Record<string, number | string>) =>
    (m as unknown as Record<string, (p?: Record<string, number | string>) => string>)[key](params);

  let dialog: HTMLDialogElement;
  let intoId = $state<string | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  const into = $derived(others.find((p) => p.id === intoId) ?? null);
  const moved = $derived.by(() => {
    if (!into) return "";
    const names = { from: payee.name, into: into.name };
    const { operationCount, scheduleCount } = payee;
    if (operationCount === 0 && scheduleCount === 0) return m.payee_merge_nothing(names);
    return m.payee_merge_moves({
      ...names,
      operations: text(opsKey(operationCount, currentLocale.value), { count: operationCount }),
      schedules: text(schedulesKey(scheduleCount, currentLocale.value), { count: scheduleCount }),
    });
  });

  onMount(() => dialog.showModal());

  async function confirm() {
    if (busy || !into) return;
    busy = true;
    error = null;
    try {
      error = await onconfirm(into.id);
    } catch {
      error = "payee_error_generic";
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="dialog merge" aria-labelledby="payee-merge-title" {onclose}>
  <h2 id="payee-merge-title" class="text-xl title">{m.payee_merge_title({ name: payee.name })}</h2>
  <div class="mt-4 flex flex-col gap-2">
    <label class="label" for="payee-merge-into">{m.payee_merge_into()}</label>
    <PayeePicker id="payee-merge-into" {workspaceId} payees={others} bind:payeeId={intoId} initialName={null} recentIds={[]}
      creatable={false} label={m.payee_merge_into()} placeholder={m.payee_search_label()} />
  </div>
  <div id="payee-merge-body" role="status">
    {#if into}
      <p class="body">{moved}</p>
      <p class="body">{m.payee_merge_final({ name: payee.name })}</p>
    {/if}
  </div>
  {#if error}<p role="alert" class="alert alert-danger mt-4">{text(error)}</p>{/if}
  <div class="mt-6 flex flex-wrap justify-end gap-3">
    <button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>{m.payee_merge_cancel()}</button>
    <button type="button" class="btn btn-danger" disabled={busy || !into} aria-describedby="payee-merge-body" onclick={confirm}>{m.payee_merge_confirm()}</button>
  </div>
</dialog>

<style>
  .merge { width: min(30rem, calc(100vw - 1rem)); }
  .title { margin: 0; overflow-wrap: anywhere; }
  .body { margin: var(--space-4) 0 0; overflow-wrap: anywhere; }
  /* The list of the selector unfolds past the edge of the dialog; on a phone it is a sheet of its own. */
  @media (min-width: 761px) {
    .merge { overflow: visible; }
  }
</style>
