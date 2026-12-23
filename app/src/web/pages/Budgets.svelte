<script lang="ts">
  import { onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchAccountList, type WorkspaceSummary } from "../lib/api";
  import type { AccountWithBalances } from "../lib/accounts";
  import { deleteBudget, fetchBudgets, fetchTracking, reviseBudget } from "../lib/budgets-api";
  import { budgetsState } from "../lib/budgets-empty";
  import { budgetErrorKey, budgetRows, monthOf, nestedBudgetIds, targetOf, targetText, type Budget, type TrackingYear } from "../lib/budgets-page";
  import { fetchCategories } from "../lib/categories-api";
  import type { CategoryNode } from "../lib/category-manage";
  import { plainToast, type ToastData } from "../lib/toast";
  import { onDataChanged } from "../lib/app-events";
  import { latestOnly } from "../lib/latest";
  import { localToday } from "../lib/today";
  import BudgetDeleteDialog from "../components/BudgetDeleteDialog.svelte";
  import BudgetDialog from "../components/BudgetDialog.svelte";
  import BudgetRow from "../components/BudgetRow.svelte";
  import BudgetTable from "../components/BudgetTable.svelte";
  import BudgetsEmptyText from "../components/BudgetsEmptyText.svelte";
  import EmptyMark from "../components/EmptyMark.svelte";
  import Toast from "../components/Toast.svelte";

  /** `oncount` tells the header menu how many Budgets there are, so it never counts them again. */
  let { workspace, oncount }: { workspace: WorkspaceSummary; oncount: (count: number) => void } = $props();

  const id = $derived(workspace.id);
  const FIRST_YEAR = 2000;
  const LAST_YEAR = 2100;

  let today = $state(localToday());
  let year = $state(Number(localToday().slice(0, 4)));
  let budgets = $state<Budget[] | null>(null);
  let categories = $state<CategoryNode[]>([]);
  let accounts = $state<AccountWithBalances[]>([]);
  let tracking = $state<TrackingYear | null>(null);
  let failed = $state(false);
  let loadingYear = $state(false);
  let toast = $state<ToastData | null>(null);
  /** The rows that are open: several at once. */
  let opened = $state<Set<string>>(new Set());
  /** The dialog: a new Budget or one to edit; `opener` takes the focus back. */
  let dialog = $state<{ budget?: Budget; opener: HTMLElement | null } | null>(null);
  let deleting = $state<{ budget: Budget; opener: HTMLElement | null } | null>(null);

  const emptyState = $derived(budgetsState({ shown: 0, budgets: 0, accounts: accounts.length, categories: categories.length }) as "no-account" | "no-category" | "ready");
  const rows = $derived(budgets ? budgetRows(budgets, categories, tracking, { year, today }) : []);
  const active = $derived(rows.filter((r) => !r.inactive));
  const inactive = $derived(rows.filter((r) => r.inactive));
  const nestedActive = $derived(nestedBudgetIds(active));
  const nestedInactive = $derived(nestedBudgetIds(inactive));
  const say = (message: string) => (toast = plainToast(message));
  const text = (key: string) => (m as unknown as Record<string, () => string>)[key]();

  const nextLoad = latestOnly();
  /** `quiet`: a read again of the Budgets on screen, which stay as they are if a request fails. */
  async function load(quiet = false) {
    failed = false;
    today = localToday();
    const isLatest = nextLoad();
    const asked = year;
    const [list, tree, accountList, tracked] = await Promise.all([
      fetchBudgets(id).catch(() => null),
      fetchCategories(id).catch(() => null),
      fetchAccountList(id).catch(() => null),
      fetchTracking(id, asked, today).catch(() => null),
    ]);
    // Another year chosen meanwhile has its own tracking.
    if (!isLatest() || asked !== year) return;
    if (!list || !tree || !accountList || !tracked) {
      if (!quiet) failed = true;
      return;
    }
    categories = tree.categories;
    accounts = accountList.accounts;
    tracking = tracked;
    budgets = list;
    oncount(list.length);
  }

  async function loadYear(next: number) {
    if (next < FIRST_YEAR || next > LAST_YEAR || loadingYear) return;
    loadingYear = true;
    const tracked = await fetchTracking(id, next, today).catch(() => null);
    loadingYear = false;
    if (!tracked) {
      say(m.budget_error_generic());
      return;
    }
    year = next;
    tracking = tracked;
  }

  onMount(() => {
    void load();
    return onDataChanged(() => void load(budgets !== null));
  });

  function toggle(budgetId: string) {
    const next = new Set(opened);
    if (!next.delete(budgetId)) next.add(budgetId);
    opened = next;
  }

  function closeDialog() {
    const opener = dialog?.opener;
    dialog = null;
    if (opener && document.contains(opener)) opener.focus();
  }

  function closeDelete() {
    const opener = deleting?.opener;
    deleting = null;
    if (opener && document.contains(opener)) opener.focus();
    else void tick().then(() => document.querySelector<HTMLElement>("main")?.focus());
  }

  function saved(budget: Budget, created: boolean, tree: readonly CategoryNode[]) {
    // The tree of the form: it has a category created in it, which `categories` does not yet.
    const found = targetOf(budget, tree);
    const target = found ? targetText(found) : "";
    say(created ? m.budget_toast_created({ name: target }) : m.budget_toast_updated({ name: target }));
    void load();
  }

  function name(budget: Budget): string {
    const row = rows.find((r) => r.budget.id === budget.id);
    if (row) return targetText(row.target);
    const found = categories.flatMap((c) => (budget.categoryId === c.id ? [c.name] : c.subcategories.filter((s) => s.id === budget.subcategoryId).map((s) => `${c.name} › ${s.name}`)));
    return found[0] ?? "";
  }

  /** "Turn off": a revision of the current month (of the start month when the Budget has not started). */
  async function deactivate(budget: Budget): Promise<string | null> {
    const month = budget.startMonth > monthOf(today) ? budget.startMonth : monthOf(today);
    const out = await reviseBudget(id, budget.id, { month, active: false, today });
    if ("code" in out) return budgetErrorKey(out.code).key;
    say(m.budget_toast_deactivated({ name: name(budget) }));
    deleting = null;
    await load();
    return null;
  }

  async function remove(budget: Budget): Promise<string | null> {
    const label = name(budget);
    const code = await deleteBudget(id, budget.id);
    if (code && code !== "budget_not_found") return budgetErrorKey(code).key;
    deleting = null;
    say(m.budget_toast_deleted({ name: label }));
    await load();
    await tick();
    document.querySelector<HTMLElement>("main")?.focus();
    return null;
  }

  const count = (n: number) => (n === 1 ? m.budget_page_count_one() : m.budget_page_count_many({ count: n }));
</script>

<section class="page panel" data-page="budgets" aria-busy={(!budgets && !failed) || loadingYear}>
  <header class="head">
    <h1 class="title">{m.budget_page_title()}</h1>
    {#if budgets && budgets.length > 0}
      <div class="head-actions">
        <div class="yearsel" role="group" aria-label={m.budget_year_label()}>
          <button type="button" class="btn btn-secondary yr" aria-label={m.budget_year_previous()} disabled={loadingYear || year <= FIRST_YEAR} onclick={() => loadYear(year - 1)}>‹</button>
          <output class="yr-value" aria-live="polite">{year}</output>
          <button type="button" class="btn btn-secondary yr" aria-label={m.budget_year_next()} disabled={loadingYear || year >= LAST_YEAR} onclick={() => loadYear(year + 1)}>›</button>
        </div>
        <button type="button" class="btn btn-primary" data-testid="add-budget" onclick={(e) => (dialog = { opener: e.currentTarget })}>{m.budget_page_add()}</button>
      </div>
    {/if}
  </header>

  {#if failed}
    <div class="state">
      <p class="alert alert-danger" role="alert">{m.budget_page_load_error()}</p>
      <button type="button" class="btn btn-secondary mt-3" onclick={() => load()}>{m.budget_page_retry()}</button>
    </div>
  {:else if !budgets}
    <p class="state muted" role="status">{m.budget_page_loading()}</p>
  {:else if budgets.length === 0}
    <div class="empty" data-testid="budgets-empty">
      <EmptyMark name="budgets" />
      <h2 class="empty-title">{m.budget_page_empty_title()}</h2>
      <BudgetsEmptyText workspaceId={id} state={emptyState} place="page" oncreate={(opener) => (dialog = { opener })} />
    </div>
  {:else}
    <p class="help">{m.budget_page_help()} <span class="total">{count(budgets.length)}</span></p>
    <div class="register">
      <BudgetTable label={m.budget_list_label({ count: active.length })}>
        {#each active as row (row.budget.id)}
          <BudgetRow nested={nestedActive.has(row.budget.id)} {row} {year} {today} open={opened.has(row.budget.id)} ontoggle={() => toggle(row.budget.id)} onedit={(opener) => (dialog = { budget: row.budget, opener })} />
        {/each}
      </BudgetTable>
      {#if inactive.length > 0}
        <h2 class="group">{m.budget_inactive_group({ count: inactive.length })}</h2>
        <BudgetTable label={m.budget_inactive_list_label({ count: inactive.length })}>
          {#each inactive as row (row.budget.id)}
            <BudgetRow nested={nestedInactive.has(row.budget.id)} {row} {year} {today} open={opened.has(row.budget.id)} ontoggle={() => toggle(row.budget.id)} onedit={(opener) => (dialog = { budget: row.budget, opener })} />
          {/each}
        </BudgetTable>
      {/if}
    </div>
  {/if}
</section>

{#if dialog}
  {#key dialog}
    <BudgetDialog workspaceId={id} budget={dialog.budget} {categories} {accounts} {today} onsaved={saved}
      onremove={(budget) => (deleting = { budget, opener: dialog?.opener ?? null })} onclose={closeDialog} />
  {/key}
{/if}

{#if deleting}
  {#key deleting}
    <BudgetDeleteDialog name={name(deleting.budget)} inactive={rows.find((r) => r.budget.id === deleting!.budget.id)?.inactive ?? false}
      ondeactivate={() => deactivate(deleting!.budget)} onconfirm={() => remove(deleting!.budget)} onclose={closeDelete} />
  {/key}
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}

<style>
  .page { min-width: 0; }
  .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-2); }
  .title { margin: 0; font-size: var(--text-2xl); }
  .head-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
  .yearsel { display: flex; align-items: center; gap: var(--space-1); }
  .yr { min-width: 2.75rem; padding: 0; }
  .yr-value { min-width: 3.5rem; text-align: center; font: var(--weight-semibold) var(--text-base) var(--font-mono); }
  .help { margin: 0 0 var(--space-4); font-size: var(--text-sm); color: var(--ink-muted); }
  .total { font-family: var(--font-mono); font-size: var(--text-xs); white-space: nowrap; }
  .state { padding: var(--space-4) 0; }
  .muted { color: var(--ink-muted); }
  .empty { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; color: var(--ink-faint); }
  .empty-title { margin: 0; font-size: var(--text-lg); font-weight: var(--weight-medium); color: var(--ink); }
  .empty { container-type: inline-size; font-size: var(--text-sm); }
  .empty :global(p) { margin: 0; max-width: 32rem; color: var(--ink-muted); text-wrap: pretty; }
  .empty :global(ol) { max-width: 32rem; }
  .empty :global(.btn) { margin-top: var(--space-3); }
  /* The text of the steps is centred, their numbers hang on its left: the right padding is the width of a number. */
  @container (min-width: 24rem) {
    .empty :global(ol) { padding-right: 1.8rem; }
  }

  .register { min-width: 0; }
  .group { margin: var(--space-5) 0 var(--space-2); font: var(--weight-medium) var(--text-xs) var(--font-mono); letter-spacing: var(--tracking-label); text-transform: uppercase; color: var(--ink-muted); }
</style>
