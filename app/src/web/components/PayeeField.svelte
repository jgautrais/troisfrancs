<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { Payee } from "../lib/payees-api";
  import { payeesPath } from "../lib/routes";
  import { fieldIds } from "./operation-dialog-ids";
  import PayeePicker from "./PayeePicker.svelte";

  /** The payee of an operation: the selector, the link to the list of payees, the error of the field. */
  let { workspaceId, payees = $bindable(), payeeId = $bindable(), initialName, recentIds, error, text, onpick }: {
    workspaceId: string;
    payees: Payee[] | null;
    payeeId: string | null;
    initialName: string | null;
    recentIds: string[];
    error: { key: string } | undefined;
    text: (key: string) => string;
    onpick: (payee: Payee | null) => void;
  } = $props();
</script>

<div class="sheet-wide flex flex-col gap-2">
  <div class="flex items-center justify-between gap-3">
    <label class="label" for={fieldIds.payee}>{m.payee_label()}</label>
    <a class="cpick-manage" href={payeesPath(workspaceId)}>{m.payee_manage()}</a>
  </div>
  <PayeePicker id={fieldIds.payee} {workspaceId} bind:payees bind:payeeId {initialName} {recentIds} {onpick}
    invalid={!!error} describedBy={error ? "operation-payee-error" : undefined} />
  {#if error}<p id="operation-payee-error" class="m-0 text-sm text-danger" role="alert">{text(error.key)}</p>{/if}
</div>
