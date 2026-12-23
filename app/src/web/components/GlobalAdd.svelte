<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchAccountList, type WorkspaceSummary } from "../lib/api";
  import type { AccountWithBalances } from "../lib/accounts";
  import { addTarget, type AddTarget } from "../lib/add-target";
  import { dataChanged, onAddRequested, recentRows, requestAdd, type RecentRows } from "../lib/app-events";
  import { fetchCategories } from "../lib/categories-api";
  import type { CategoryNode } from "../lib/category-manage";
  import { recentFilings } from "../lib/category-picker";
  import { operationFlow } from "../lib/operation-flow";
  import { recentPayeeIds } from "../lib/payee-picker";
  import { fetchPayees, type Payee } from "../lib/payees-api";
  import type { Route } from "../lib/routes";
  import { shortcutAllowed } from "../lib/shortcut-guard";
  import { localToday } from "../lib/today";
  import { plainToast, type ToastData } from "../lib/toast";
  import AccountDialog from "./AccountDialog.svelte";
  import { flowTexts } from "./flow-texts";
  import OperationDialog from "./OperationDialog.svelte";
  import Toast from "./Toast.svelte";

  /**
   * The one place a transaction is added from, on every page of a signed-in user: it listens for the `n` key and for the
   * add buttons (`requestAdd`). Without an Account, it creates one first. Once something was saved, `dataChanged` lets the
   * page read again.
   */
  let { workspace, route }: { workspace: WorkspaceSummary; route: Route } = $props();

  type Adding =
    | { kind: "account" }
    | ({ kind: "operation"; accounts: AccountWithBalances[]; today: string; recent: RecentRows } & AddTarget);

  let adding = $state<Adding | null>(null);
  let toast = $state<ToastData | null>(null);
  let categories = $state<CategoryNode[] | null>(null);
  let payees = $state<Payee[] | null>(null);
  /** From the request until the dialog is gone: a second request is ignored. */
  let busy = false;
  let opener: HTMLElement | null = null;
  /** The categories and payees the page knows of; null before the first dialog. */
  let listsSeen: string | null = null;
  let flashed: string | undefined;

  const listed = () => JSON.stringify([categories?.flatMap((c) => [c.id, ...c.subcategories.map((s) => s.id)]), payees?.map((p) => p.id)]);

  // The selectors create a category or a payee at once, whether the transaction is then saved or not. The answer may
  // even come after the dialog is gone.
  $effect(() => {
    const now = listed();
    if (listsSeen === null || now === listsSeen) return;
    listsSeen = now;
    untrack(() => dataChanged());
  });

  async function open(from: HTMLElement | null) {
    if (busy) return;
    busy = true;
    opener = from;
    const [list, tree, names] = await Promise.all([
      fetchAccountList(workspace.id),
      fetchCategories(workspace.id).catch(() => null),
      fetchPayees(workspace.id).catch(() => null),
    ]);
    // Another dialog was opened while the answers were on their way: it keeps the screen.
    if (document.querySelector("dialog[open]")) {
      busy = false;
    } else if (!list) {
      busy = false;
      toast = plainToast(m.accounts_error());
    } else if (list.accounts.length === 0) {
      adding = { kind: "account" };
    } else {
      // A list that failed stays null: the dialog asks for it again.
      categories = tree?.categories ?? null;
      payees = names;
      listsSeen = listed();
      const today = localToday();
      adding = { kind: "operation", accounts: list.accounts, today, recent: recentRows(), ...addTarget(route, location.search, list.accounts, today) };
    }
  }

  async function close() {
    adding = null;
    busy = false;
    await tick();
    if (opener?.isConnected) opener.focus();
  }

  const flow = operationFlow(
    {
      workspaceId: () => workspace.id,
      toast: (t) => (toast = t),
      flash: (id) => (flashed = id),
      refresh: () => dataChanged({ flash: flashed }),
    },
    flowTexts,
  );

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== "n" || !shortcutAllowed(event)) return;
    event.preventDefault();
    requestAdd(document.activeElement as HTMLElement | null);
  }

  onMount(() => onAddRequested((from) => void open(from)));
</script>

<svelte:window {onkeydown} />

{#if adding?.kind === "operation"}
  <OperationDialog workspaceId={workspace.id} accounts={adding.accounts} accountId={adding.accountId} transferSourceId={adding.transferSourceId} today={adding.today}
    bind:categories recent={recentFilings(adding.recent.filings, categories ?? [], { categoryId: null, subcategoryId: null }, 4)}
    bind:payees recentPayees={recentPayeeIds(adding.recent.payees, payees ?? [])}
    onsaved={flow.saved} ontransfersaved={flow.transferSaved} onclose={close} />
{:else if adding?.kind === "account"}
  <AccountDialog workspaceId={workspace.id} note={m.account_dialog_add_note()} onsaved={() => dataChanged()} onclose={close} />
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} action={toast.action} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}
