<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { AccountWithBalances } from "../lib/accounts";
  import { fetchActiveBudgets, fetchBudgets } from "../lib/budgets-api";
  import { budgetsState } from "../lib/budgets-empty";
  import { dashboardGroups, nestedBudgetIds, targetOf, targetText, type Budget, type DashboardTracking } from "../lib/budgets-page";
  import { fetchCategories } from "../lib/categories-api";
  import type { CategoryNode } from "../lib/category-manage";
  import { latestOnly } from "../lib/latest";
  import { budgetsPath } from "../lib/routes";
  import BudgetDialog from "./BudgetDialog.svelte";
  import BudgetRow from "./BudgetRow.svelte";
  import BudgetTable from "./BudgetTable.svelte";
  import BudgetsEmptyText from "./BudgetsEmptyText.svelte";
  import EmptyBox from "./EmptyBox.svelte";

  /**
   * The "Budgets" section of the home page (DESIGN.md, "Budgets on the home page"): the active Budgets of the current year, one card
   * per Budget, grouped by currency, the same card as the Budgets page. One request for those (plus the category tree for the
   * names and colours); only when there is none to show, one more tells whether the workspace has any Budget at all. Without any,
   * the section says what is missing, and creates the first one in place.
   */
  let { workspaceId, today, reload = 0, accounts, onretry, oncount, oncreated, onformclosed }: {
    workspaceId: string;
    today: string;
    reload?: number;
    /** The accounts as the home page has them: null while loading. */
    accounts: AccountWithBalances[] | "error" | null;
    /** "Try again" also asks the home page for its accounts. */
    onretry: () => void;
    /** How many Budgets there are, whenever this section learns it: the header menu shows it. */
    oncount: (count: number) => void;
    /** A Budget was created here: what depends on the Budgets is to be fetched again, this section included (`reload`). */
    oncreated: (name: string) => void;
    /** The form was closed without creating a Budget: a category may have been created in it all the same. */
    onformclosed: () => void;
  } = $props();

  /** `null` while loading, `"error"` when a request failed. `total` is only asked for when there is no Budget to show. */
  let loaded = $state<{ tracking: DashboardTracking; categories: CategoryNode[]; total: number | null } | "error" | null>(null);
  let opened = $state<Set<string>>(new Set());
  /** The creation form; `opener` takes the focus back. */
  let dialog = $state<{ opener: HTMLElement } | null>(null);
  let created = false;
  let manage = $state<HTMLAnchorElement>();
  const next = latestOnly();
  let shown: string | null = null;

  async function load(id: string, day: string) {
    const isLatest = next();
    const [tracking, tree] = await Promise.all([fetchActiveBudgets(id, day).catch(() => null), fetchCategories(id).catch(() => null)]);
    let total: number | null = null;
    let failed = !tracking || !tree;
    if (tracking && tree && dashboardGroups(tracking, tree.categories, day).length === 0) {
      const list = await fetchBudgets(id).catch(() => null);
      if (list) total = list.length;
      else failed = true;
    }
    if (!isLatest()) return;
    loaded = failed ? "error" : { tracking: tracking!, categories: tree!.categories, total };
    if (total !== null) oncount(total);
  }

  $effect(() => {
    const id = workspaceId;
    const day = today;
    void reload;
    if (shown !== id) {
      loaded = null;
      opened = new Set();
      dialog = null;
    }
    shown = id;
    void load(id, day);
  });

  const data = $derived(loaded && loaded !== "error" ? loaded : null);
  const groups = $derived(data ? dashboardGroups(data.tracking, data.categories, today) : []);
  const year = $derived(data ? data.tracking.year : 0);
  const view = $derived(
    loaded === "error"
      ? "error"
      : !data
        ? "loading"
        : budgetsState({ shown: groups.length, budgets: data.total, accounts: Array.isArray(accounts) ? accounts.length : accounts, categories: data.categories.length }),
  );
  // The sentence is one message, so that each language places its link where it wants.
  const idle = $derived(m.home_budgets_idle_text({ page: "\n" }).split("\n"));

  function toggle(budgetId: string) {
    const set = new Set(opened);
    if (!set.delete(budgetId)) set.add(budgetId);
    opened = set;
  }

  function retry() {
    onretry();
    void load(workspaceId, today);
  }

  function saved(budget: Budget, _created: boolean, tree: readonly CategoryNode[]) {
    created = true;
    const target = targetOf(budget, tree);
    oncreated(target ? targetText(target) : "");
    fetchBudgets(workspaceId).then((list) => list && oncount(list.length)).catch(() => undefined);
  }

  /** The button that opened the form is gone once a Budget exists: the focus then goes to the link of the section. */
  function closeDialog() {
    const opener = dialog?.opener;
    dialog = null;
    if (created) manage?.focus();
    else {
      opener?.focus();
      onformclosed();
      void load(workspaceId, today);
    }
    created = false;
  }
</script>

<section aria-labelledby="budgets-title" data-section="budgets" class="panel">
  <div class="panel-head">
    <h2 id="budgets-title" class="label">{m.home_budgets_title()}</h2>
    <a bind:this={manage} class="panel-manage" href={budgetsPath(workspaceId)} aria-label={m.home_budgets_manage_aria()}>{m.panel_manage()}</a>
  </div>
  {#if view === "loading"}
    <p class="text-ink-muted" role="status">{m.home_budgets_loading()}</p>
  {:else if view === "error"}
    <p role="alert" class="alert alert-danger">{m.home_budgets_error()}</p>
    <button type="button" class="btn btn-secondary mt-3" onclick={retry}>{m.home_budgets_retry()}</button>
  {:else if view === "idle"}
    <p class="m-0 text-ink">{m.home_budgets_idle_title()}</p>
    <p class="idle mt-1 mb-0 text-sm text-ink-muted">{idle[0]}<a href={budgetsPath(workspaceId)}>{m.home_budgets_idle_link()}</a>{idle[1]}</p>
  {:else if view === "active"}
    {#each groups as group (group.currency)}
      {@const nested = nestedBudgetIds(group.rows)}
      <div class="bgroup" data-currency={group.currency}>
        <h3 class="bcur">{group.currency}</h3>
        <BudgetTable label={m.home_budgets_list_label({ currency: group.currency, count: group.rows.length })}>
          {#each group.rows as row (row.budget.id)}
            <BudgetRow {row} {year} {today} open={opened.has(row.budget.id)} ontoggle={() => toggle(row.budget.id)} nested={nested.has(row.budget.id)} />
          {/each}
        </BudgetTable>
      </div>
    {/each}
  {:else}
    <EmptyBox mark="budgets" title={m.budget_page_empty_title()}>
      <BudgetsEmptyText {workspaceId} state={view} place="home" oncreate={(opener) => (dialog = { opener })} />
    </EmptyBox>
  {/if}
</section>

{#if dialog && data && Array.isArray(accounts)}
  <BudgetDialog {workspaceId} categories={data.categories} {accounts} {today} onsaved={saved} onclose={closeDialog} />
{/if}

<style>
  .idle a { color: var(--ink); text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }
  .bgroup { min-width: 0; margin-bottom: var(--space-4); }
  .bcur { margin: 0 0 var(--space-1); padding-bottom: var(--space-1); font: var(--weight-medium) var(--text-xs) var(--font-mono); letter-spacing: var(--tracking-label); text-transform: uppercase; color: var(--ink-muted); border-bottom: 1px solid var(--line); }
</style>
