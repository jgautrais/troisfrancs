<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { WorkspaceSummary } from "../lib/api";
  import { budgetsPath, categoriesPath, operationsPath, payeesPath, recurrencesPath, workspacePath } from "../lib/routes";
  import { dismissable } from "../actions/dismissable";
  import { nextIndex, sortWorkspaces, swatchColor } from "../lib/workspace-menu";

  /** `current` is null outside a workspace (profile, management page): nothing is marked. */
  let { workspaces, current, categoryCount = null, payeeCount = null, recurrenceCount = null, budgetCount = null, page = "" }: { workspaces: WorkspaceSummary[]; current: WorkspaceSummary | null; categoryCount?: number | null; payeeCount?: number | null; recurrenceCount?: number | null; budgetCount?: number | null; page?: string } = $props();

  let details = $state<HTMLDetailsElement>();
  const sorted = $derived(sortWorkspaces(workspaces));

  const items = () => [...(details?.querySelectorAll<HTMLElement>("[data-item]") ?? [])];

  function onKeydown(event: KeyboardEvent) {
    if (!details?.open) return;
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const list = items();
      const index = nextIndex(list.indexOf(document.activeElement as HTMLElement), event.key, list.length);
      list[index]?.focus();
    }
  }

  /** Opening with the arrow keys lands on the current entry, or the first one. */
  function onSummaryKeydown(event: KeyboardEvent) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (details) details.open = true;
    queueMicrotask(() => {
      const list = items();
      (list.find((el) => el.getAttribute("aria-current")) ?? list[0])?.focus();
    });
  }

</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -- keys bubble up from the menu entries inside -->
<details bind:this={details} class="group relative flex min-w-0 max-[760px]:static" use:dismissable onkeydown={onKeydown}>
  <summary class="cell max-w-full cursor-pointer select-none list-none gap-2" onkeydown={onSummaryKeydown}>
    {#if current}
      <span class="dot" style:background-color={swatchColor(current.color)} aria-hidden="true"></span>
      <!-- On a phone the label sits above the name, which is cut with an ellipsis, so the header stays on one line. -->
      <span class="min-w-0 truncate max-[760px]:flex max-[760px]:flex-col"><span class="label mr-2 max-[760px]:mr-0">{m.workspace_label()}</span><span data-ws-name class="max-[760px]:truncate">{current.name}</span></span>
    {:else}
      <span>{m.workspace_choose()}</span>
    {/if}
  </summary>
  <!-- No box while closed (a hidden box can still widen the page on iOS); on a phone it spans the header row, so it never leaves the screen. -->
  <div class="absolute left-0 top-full z-10 hidden min-w-64 max-w-[calc(100vw-2rem)] border border-line-strong bg-card group-open:block max-[760px]:inset-x-0 max-[760px]:min-w-0 max-[760px]:max-w-none">
    <ul class="m-0 list-none p-0" aria-label={m.workspace_list_label()}>
      {#each sorted as workspace (workspace.id)}
        {@const isCurrent = workspace.id === current?.id}
        <li>
          <a href={workspacePath(workspace.id)} data-item class="menu-item" aria-current={isCurrent ? "true" : undefined}>
            <span class="dot" style:background-color={swatchColor(workspace.color)} aria-hidden="true"></span>
            <span class="flex-1">{workspace.name}</span>
            {#if isCurrent}
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" class="shrink-0">
                <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="2" />
              </svg>
            {/if}
          </a>
        </li>
      {/each}
    </ul>
    <!-- The "Manage" group: header row, then Categories and Payees (inside a workspace only) and Workspaces. -->
    <div class="menu-group" role="presentation">{m.nav_manage()}</div>
    {#if current}
      <a href={operationsPath(current.id)} data-item class="menu-item menu-link border-t border-line">
        <span class="flex-1">{m.nav_operations()}</span>
        <span aria-hidden="true">→</span>
      </a>
      <a href={categoriesPath(current.id)} data-item class="menu-item menu-link border-t border-line">
        <span class="flex-1">{m.nav_categories()}</span>
        {#if categoryCount !== null}<span class="font-mono text-xs text-ink-muted" aria-label={m.category_menu_count_label({ count: categoryCount })}>{categoryCount}</span>{/if}
        <span aria-hidden="true">→</span>
      </a>
      <a href={payeesPath(current.id)} data-item class="menu-item menu-link border-t border-line">
        <span class="flex-1">{m.nav_payees()}</span>
        {#if payeeCount !== null}<span class="font-mono text-xs text-ink-muted" aria-label={m.payee_menu_count_label({ count: payeeCount })}>{payeeCount}</span>{/if}
        <span aria-hidden="true">→</span>
      </a>
      <a href={recurrencesPath(current.id)} data-item class="menu-item menu-link border-t border-line" aria-current={page === "recurrences" ? "page" : undefined}>
        <span class="flex-1">{m.nav_recurrences()}</span>
        {#if recurrenceCount !== null}<span class="font-mono text-xs text-ink-muted" aria-label={m.recur_menu_count_label({ count: recurrenceCount })}>{recurrenceCount}</span>{/if}
        <span aria-hidden="true">→</span>
      </a>
      <a href={budgetsPath(current.id)} data-item class="menu-item menu-link border-t border-line" aria-current={page === "budgets" ? "page" : undefined}>
        <span class="flex-1">{m.nav_budgets()}</span>
        {#if budgetCount !== null}<span class="font-mono text-xs text-ink-muted" aria-label={m.budget_menu_count_label({ count: budgetCount })}>{budgetCount}</span>{/if}
        <span aria-hidden="true">→</span>
      </a>
    {/if}
    <a href="/workspaces" data-item class="menu-item menu-link border-t border-line">
      <span class="flex-1">{m.nav_workspaces()}</span>
      <span aria-hidden="true">→</span>
    </a>
  </div>
</details>
