<script lang="ts">
  import { m } from "../paraglide/messages";
  import { fetchAccountList, type CurrentUser, type WorkspaceSummary } from "../lib/api";
  import { sortAccounts, type Account, type AccountWithBalances, type CurrencyTotal } from "../lib/accounts";
  import { swatchColor } from "../lib/workspace-menu";
  import { latestOnly } from "../lib/latest";
  import Amount from "../components/Amount.svelte";

  /**
   * `oncreate` opens the account creation dialog and `onedit` the edition of an account: both are
   * given by the page that hosts the dialog, and do nothing until it exists.
   */
  let { user, workspace, reload = 0, oncreate = () => {}, onedit = () => {} }: {
    user: CurrentUser;
    workspace: WorkspaceSummary;
    /** Changes whenever the accounts were modified elsewhere: the list is fetched again, without the loading state. */
    reload?: number;
    oncreate?: () => void;
    onedit?: (account: Account) => void;
  } = $props();

  /** `null` while loading, `"error"` when the request failed. */
  let loaded = $state<{ accounts: AccountWithBalances[]; totals: CurrencyTotal[] } | "error" | null>(null);

  let shownWorkspace: string | null = null;
  const nextRequest = latestOnly();

  $effect(() => {
    const id = workspace.id;
    void reload;
    if (shownWorkspace !== id) loaded = null;
    shownWorkspace = id;
    // Answers can come back in any order, or fail: only the latest request counts.
    const isLatest = nextRequest();
    fetchAccountList(id)
      .catch(() => null)
      .then((list) => {
        if (isLatest()) loaded = list ?? "error";
      });
  });

  const accounts = $derived(loaded && loaded !== "error" ? sortAccounts(loaded.accounts) : []);
  const totals = $derived(loaded && loaded !== "error" ? loaded.totals : []);
</script>

<section class="mx-auto flex max-w-3xl flex-col gap-8" data-workspace={workspace.id}>
  <div>
    <p class="label flex items-center gap-3"><span class="section-no">01</span>{m.app_name()}</p>
    <h1 class="mt-4 text-3xl">{m.home_greeting({ name: user.name })}</h1>
  </div>

  <section aria-labelledby="accounts-title">
    <h2 id="accounts-title" class="label mb-3">{m.accounts_title()}</h2>
    {#if loaded === null}
      <p class="text-ink-muted" role="status">{m.accounts_loading()}</p>
    {:else if loaded === "error"}
      <p role="alert" class="alert alert-danger">{m.accounts_error()}</p>
    {:else if accounts.length === 0}
      <div class="flex flex-col items-start gap-4 border border-line-strong bg-band p-6 rounded-field" data-empty="accounts">
        <p class="text-ink-muted">{m.accounts_empty()}</p>
        <button type="button" class="btn btn-primary" onclick={oncreate}>{m.accounts_create()}</button>
      </div>
    {:else}
      <ul class="m-0 list-none border-t border-line p-0">
        {#each accounts as a (a.id)}
          <li class="border-b border-line" data-account={a.name}>
            <button type="button" class="flex w-full items-center gap-3 py-3 text-left" aria-label={m.account_edit_aria({ name: a.name })} onclick={() => onedit(a)}>
              <span class="dot" style:background-color={swatchColor(a.color)} aria-hidden="true"></span>
              <span class="flex-1 text-ink">{a.name}</span>
              <Amount value={a.balance} currency={a.currency} size="small" />
            </button>
          </li>
        {/each}
      </ul>
      <button type="button" class="btn btn-secondary mt-4" onclick={oncreate}>{m.account_add()}</button>
      <div class="mt-6 flex flex-col items-end gap-2" data-totals>
        <h3 class="label">{m.accounts_totals()}</h3>
        {#each totals as t (t.currency)}
          <Amount value={t.balance} currency={t.currency} size="large" />
        {/each}
      </div>
    {/if}
  </section>
</section>
