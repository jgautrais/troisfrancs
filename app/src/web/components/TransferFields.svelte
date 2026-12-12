<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { Account } from "../lib/accounts";
  import type { TransferField } from "../lib/transfer-form";
  import { fieldIds } from "./operation-dialog-ids";
  import AccountPicker from "./AccountPicker.svelte";

  /** The two accounts of a transfer: the source, and the target among the accounts of the same currency. */
  let { accounts, targets, source = $bindable(), target = $bindable(), noTarget, errorOf, text }: {
    accounts: Account[];
    targets: Account[];
    source: string;
    target: string;
    noTarget: boolean;
    errorOf: (field: TransferField) => { key: string } | undefined;
    text: (key: string) => string;
  } = $props();
</script>

<div class="flex flex-col gap-2">
  <label class="label" for={fieldIds.source}>{m.transfer_field_source()}</label>
  <AccountPicker id={fieldIds.source} {accounts} bind:value={source}
    invalid={!!errorOf("source")} describedBy={errorOf("source") ? "transfer-source-error" : undefined} />
  {#if errorOf("source")}<p id="transfer-source-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("source")!.key)}</p>{/if}
</div>

<div class="flex flex-col gap-2">
  {#if noTarget}
    <span class="label">{m.transfer_field_target()}</span>
    <p id="transfer-no-target" class="m-0 text-sm text-ink" role="status" data-testid="transfer-no-target">{m.transfer_no_target()}</p>
  {:else}
    <label class="label" for={fieldIds.target}>{m.transfer_field_target()}</label>
    <AccountPicker id={fieldIds.target} accounts={targets} bind:value={target}
      invalid={!!errorOf("target")} describedBy="transfer-target-hint{errorOf('target') ? ' transfer-target-error' : ''}" />
    <p id="transfer-target-hint" class="m-0 text-sm text-ink-muted">{m.transfer_target_hint()}</p>
    {#if errorOf("target")}<p id="transfer-target-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("target")!.key)}</p>{/if}
  {/if}
</div>
