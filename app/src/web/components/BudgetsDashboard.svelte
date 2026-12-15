<script lang="ts">
  import { m } from "../paraglide/messages";
  import { fetchActiveBudgets } from "../lib/budgets-api";
  import { dashboardGroups, type DashboardTracking } from "../lib/budgets-page";
  import { fetchCategories } from "../lib/categories-api";
  import type { CategoryNode } from "../lib/category-manage";
  import { latestOnly } from "../lib/latest";
  import { budgetsPath } from "../lib/routes";
  import BudgetRow from "./BudgetRow.svelte";

  /**
   * The "Budgets" section of the home page (DESIGN.md, "Budgets on the home page"): the active Budgets of the current year, one card
   * per Budget, grouped by currency, the same card as the Budgets page. One request for all the Budgets (plus the category tree
   * for the names and colours). Absent when there is no active Budget; a failure shows an error line with a retry.
   */
  let { workspaceId, today, reload = 0 }: { workspaceId: string; today: string; reload?: number } = $props();

  /** `null` while loading, `"error"` when a request failed. */
  let loaded = $state<{ tracking: DashboardTracking; categories: CategoryNode[] } | "error" | null>(null);
  let opened = $state<Set<string>>(new Set());
  const next = latestOnly();
  let shown: string | null = null;

  async function load(id: string, day: string) {
    const isLatest = next();
    const [tracking, tree] = await Promise.all([fetchActiveBudgets(id, day).catch(() => null), fetchCategories(id).catch(() => null)]);
    if (isLatest()) loaded = tracking && tree ? { tracking, categories: tree.categories } : "error";
  }

  $effect(() => {
    const id = workspaceId;
    const day = today;
    void reload;
    if (shown !== id) {
      loaded = null;
      opened = new Set();
    }
    shown = id;
    void load(id, day);
  });

  const groups = $derived(loaded && loaded !== "error" ? dashboardGroups(loaded.tracking, loaded.categories, today) : []);

  const year = $derived(loaded && loaded !== "error" ? loaded.tracking.year : 0);

  function toggle(budgetId: string) {
    const set = new Set(opened);
    if (!set.delete(budgetId)) set.add(budgetId);
    opened = set;
  }
</script>

{#if loaded === "error" || groups.length > 0}
  <section aria-labelledby="budgets-title" data-section="budgets">
    <h2 id="budgets-title" class="label mb-3">{m.home_budgets_title()}</h2>
    {#if loaded === "error"}
      <p role="alert" class="alert alert-danger">{m.home_budgets_error()}</p>
      <button type="button" class="btn btn-secondary mt-3" onclick={() => load(workspaceId, today)}>{m.home_budgets_retry()}</button>
    {:else}
      {#each groups as group (group.currency)}
        <div class="bgroup" data-currency={group.currency}>
          <h3 class="bcur">{group.currency}</h3>
          <div class="brow-head" aria-hidden="true">
            <span class="h-name">{m.budget_col_category()}</span>
            <span>{m.budget_col_period()}</span>
            <span class="r">{m.budget_col_limit()}</span>
            <span class="r">{m.budget_col_spent()}</span>
            <span></span>
            <span class="r">{m.budget_col_remaining()}</span>
          </div>
          <ul class="btable" aria-label={m.home_budgets_list_label({ currency: group.currency, count: group.rows.length })}>
            {#each group.rows as row (row.budget.id)}
              <BudgetRow {row} {year} {today} open={opened.has(row.budget.id)} ontoggle={() => toggle(row.budget.id)} href={budgetsPath(workspaceId)} />
            {/each}
          </ul>
        </div>
      {/each}
      <p class="ball"><a href={budgetsPath(workspaceId)}>{m.home_budgets_all()}</a></p>
    {/if}
  </section>
{/if}

<style>
  .bgroup { min-width: 0; margin-bottom: var(--space-4); }
  .bcur { margin: 0 0 var(--space-1); padding-bottom: var(--space-1); font: var(--weight-medium) var(--text-xs) var(--font-mono); letter-spacing: var(--tracking-label); text-transform: uppercase; color: var(--ink-muted); border-bottom: 1px solid var(--line); }
  .btable { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--line-strong); }
  .brow-head { display: grid; grid-template-columns: minmax(10rem, 1.7fr) 11rem 8.5rem 6.5rem 8rem 7rem; align-items: center; column-gap: var(--space-3); min-height: 2.25rem; padding: var(--space-1) var(--space-2); font: var(--weight-medium) var(--text-xs) var(--font-mono); letter-spacing: var(--tracking-label); text-transform: uppercase; color: var(--ink-muted); background: var(--bg-sunken); border-bottom: 1px solid var(--line); }
  .h-name { padding-left: 1.5rem; }
  .r { text-align: right; }
  @media (max-width: 62rem) {
    .brow-head { display: none; }
  }
  .ball { margin: 0; font-size: var(--text-sm); }
  .ball a { display: inline-flex; align-items: center; min-height: 2.75rem; color: var(--ink); text-underline-offset: 2px; }
</style>
