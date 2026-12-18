<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { Account } from "../lib/accounts";
  import { fieldIds } from "./operation-dialog-ids";
  import AccountPicker from "./AccountPicker.svelte";

  /** The account of an operation; an edited one only offers the accounts of its currency. */
  let { accounts, account = $bindable(), editing, error, text }: {
    accounts: Account[];
    account: string;
    editing: boolean;
    error: { key: string } | undefined;
    text: (key: string) => string;
  } = $props();
</script>

<div class="sheet-cell">
  <label class="label" for={fieldIds.account}>{m.operation_field_account()}</label>
  <div class="flex flex-col gap-2">
  <AccountPicker id={fieldIds.account} {accounts} bind:value={account}
    invalid={!!error} describedBy="operation-account-hint{error ? ' operation-account-error' : ''}" />
  {#if editing}<p id="operation-account-hint" class="m-0 text-sm text-ink-muted">{m.operation_account_hint()}</p>{:else}<span id="operation-account-hint" hidden></span>{/if}
  {#if error}<p id="operation-account-error" class="m-0 text-sm text-danger" role="alert">{text(error.key)}</p>{/if}
  </div>
</div>
