<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchAccountList, type WorkspaceSummary } from "../lib/api";
  import type { AccountWithBalances } from "../lib/accounts";
  import AddOperationButton from "../components/AddOperationButton.svelte";
  import OperationsList from "../components/OperationsList.svelte";
  import { onDataChanged } from "../lib/app-events";
  import { latestOnly } from "../lib/latest";

  /** `oncount` and `onpayees` tell the header menu how many categories and payees there are (the list loads them anyway). */
  let { workspace, addButton = true, oncount, onpayees = () => {} }: { workspace: WorkspaceSummary; addButton?: boolean; oncount: (count: number) => void; onpayees?: (count: number) => void } = $props();

  /** The accounts feed the account column, both filters and the dialog; their balances are not shown here. */
  let accounts = $state<AccountWithBalances[] | "error" | null>(null);
  const nextAccounts = latestOnly();

  function load() {
    const isLatest = nextAccounts();
    return fetchAccountList(workspace.id)
      .catch(() => null)
      .then((result) => {
        if (!isLatest()) return;
        // A failed second read keeps the accounts already there.
        if (result) accounts = result.accounts;
        else if (!Array.isArray(accounts)) accounts = "error";
      });
  }

  onMount(() => {
    void load();
    // An account created from the add button.
    return onDataChanged(() => void load());
  });
</script>

<section class="flex flex-col gap-5" data-workspace={workspace.id} data-page="operations">
  <div class="flex flex-wrap items-center gap-3">
    <h1 class="m-0 min-w-0 text-2xl">{m.operations_page_title()}</h1>
    {#if accounts && accounts !== "error" && accounts.length > 0}<AddOperationButton floating={addButton} />{/if}
  </div>
  {#if accounts === "error"}
    <p role="alert" class="alert alert-danger">{m.accounts_error()}</p>
  {:else if !accounts}
    <p class="text-ink-muted" role="status">{m.accounts_loading()}</p>
  {:else}
    <div class="panel">
      <OperationsList {workspace} {accounts} {oncount} {onpayees} />
    </div>
  {/if}
</section>
