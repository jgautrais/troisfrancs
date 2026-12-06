<script lang="ts">
  import { onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchAccountList, type AccountList, type WorkspaceSummary } from "../lib/api";
  import type { AccountWithBalances } from "../lib/accounts";
  import { PROJECTIONS, projectionDate, type Projection } from "../lib/account-balances";
  import {
    PAGE_SIZE,
    NO_CATEGORY,
    NO_PAYEE,
    activeFilterCount,
    apiQuery,
    changeFilter,
    changePage,
    chooseCategory,
    choosePayee,
    clearFilters,
    parseView,
    showsRunningBalance,
    sortBy,
    viewSearch,
    type SortDir,
    type SortKey,
    type View,
  } from "../lib/account-view";
  import { formatDayLong, formatDayShort } from "../lib/day-format";
  import { dayTag, groupByDay, lateDays } from "../lib/operation-groups";
  import { FLASH_MS, operationFlow } from "../lib/operation-flow";
  import { fetchCategories } from "../lib/categories-api";
  import type { CategoryNode } from "../lib/category-manage";
  import { categoryOptions, categoryToken, reconcileCategoryFilter } from "../lib/category-filter";
  import { fetchPayeeList, type Payee } from "../lib/payees-api";
  import { payeeOptions, payeeToken, reconcilePayeeFilter } from "../lib/payee-filter";
  import { recentPayeeIds } from "../lib/payee-picker";
  import { operationText, threadOf } from "../lib/operation-form";
  import { markOfRow } from "../lib/category-mark";
  import { recentFilings } from "../lib/category-picker";
  import { fetchOperationPage, updateOperation, type OperationPage, type OperationRow } from "../lib/operations-api";
  import { plainToast, type ToastData } from "../lib/toast";
  import { latestOnly } from "../lib/latest";
  import { localToday } from "../lib/today";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { swatchColor } from "../lib/workspace-menu";
  import Amount from "../components/Amount.svelte";
  import TokenFilter from "../components/TokenFilter.svelte";
  import OperationText from "../components/OperationText.svelte";
  import CategoryMark from "../components/CategoryMark.svelte";
  import OperationDialog from "../components/OperationDialog.svelte";
  import PointingBox from "../components/PointingBox.svelte";
  import Toast from "../components/Toast.svelte";
  import AccountNotFound from "./AccountNotFound.svelte";

  /** `oncount` tells the header menu how many categories there are (also after one is created from the selector), so it never counts them again. */
  let { workspace, accountId, oncount, onpayees = () => {} }: { workspace: WorkspaceSummary; accountId: string; oncount: (count: number) => void; onpayees?: (count: number) => void } = $props();

  const today = localToday();
  const text = (key: string, params?: Record<string, string | number>) =>
    (m as unknown as Record<string, (p?: Record<string, string | number>) => string>)[key](params);

  // ---- The view lives in the address ----
  const initialView = parseView(location.search);
  let view = $state<View>(initialView);
  let searchText = $state(initialView.q);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  function go(next: View, replace = false) {
    view = next;
    history[replace ? "replaceState" : "pushState"](null, "", location.pathname + viewSearch(next));
  }

  function onpopstate() {
    view = parseView(location.search);
    searchText = view.q;
  }

  function onsearch() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (searchText !== view.q) go(changeFilter(view, { q: searchText }), true);
    }, 300);
  }

  function setPage(page: number) {
    go(changePage(view, page));
    window.scrollTo({ top: 0 });
  }

  const sortValue = $derived(`${view.sort}:${view.dir}`);
  function chooseSort(value: string) {
    const [sort, dir] = value.split(":") as [SortKey, SortDir];
    go({ ...view, sort, dir, page: 1 });
  }

  // ---- Data ----
  let projection = $state<Projection>("month");
  let balancesVersion = $state(0);
  let listVersion = $state(0);
  let accounts = $state<AccountList | "error" | null>(null);
  let list = $state<OperationPage | "error" | null>(null);
  let listBusy = $state(false);
  const nextBalances = latestOnly();
  const nextList = latestOnly();

  const account = $derived<AccountWithBalances | undefined>(accounts && accounts !== "error" ? accounts.accounts.find((a) => a.id === accountId) : undefined);
  const until = $derived(projectionDate(projection, today));

  $effect(() => {
    const id = workspace.id;
    const to = until;
    void balancesVersion;
    const isLatest = nextBalances();
    fetchAccountList(id, today, to)
      .catch(() => null)
      .then((result) => {
        if (isLatest()) accounts = result ?? "error";
      });
  });

  // The category tree: the facet, the selector of the dialog and the reconciliation of the address use it.
  let categories = $state<CategoryNode[] | null>(null);
  let categoriesFailed = $state(false);
  $effect(() => {
    if (categories) oncount(categories.length);
  });

  /** Operations without category / without payee, for the "none" rows of the filters (read with the lists). */
  let uncategorizedCount = $state<number | undefined>(undefined);
  let noPayeeCount = $state<number | undefined>(undefined);

  async function loadCategories() {
    const loaded = await fetchCategories(workspace.id).catch(() => null);
    const tree = loaded?.categories ?? null;
    if (loaded) uncategorizedCount = loaded.uncategorizedCount;
    if (tree) categories = tree;
    else categoriesFailed = true;
  }

  // The payees: the filter, the selector of the dialog and the reconciliation of the address use them.
  let payees = $state<Payee[] | null>(null);
  let payeesFailed = $state(false);
  // Like the categories, the count of payees goes to the header menu, also after one is created from the selector.
  $effect(() => {
    if (payees) onpayees(payees.length);
  });

  async function loadPayees() {
    const fresh = await fetchPayeeList(workspace.id).catch(() => null);
    if (fresh) {
      payees = fresh.payees;
      noPayeeCount = fresh.noPayeeCount;
    } else payeesFailed = true;
  }

  // An address naming a payee that no longer exists (or of another workspace): the filter goes, silently.
  $effect(() => {
    if (!payees) return;
    const fixed = reconcilePayeeFilter(view, payees);
    if (fixed !== view) go(fixed, true);
  });

  // An address naming a category that no longer exists, or a subcategory that is not its own: the filter goes, silently.
  $effect(() => {
    if (!categories) return;
    const fixed = reconcileCategoryFilter(view, categories);
    if (fixed !== view) go(fixed, true);
  });

  // The list depends on the account's id, not on the object: the balances reload gives it a new identity.
  const knownAccountId = $derived(account?.id);

  $effect(() => {
    const id = workspace.id;
    const query = apiQuery(accountId, view);
    void listVersion;
    if (!knownAccountId) return;
    // A category filter waits for the tree: an id the tree does not know is dropped before the first request.
    if (view.category !== "" && view.category !== NO_CATEGORY && !categories && !categoriesFailed) return;
    // The same for a payee filter: an unknown id is dropped before the first request.
    if (view.payee !== "" && view.payee !== NO_PAYEE && !payees && !payeesFailed) return;
    const isLatest = nextList();
    listBusy = true;
    fetchOperationPage(id, query)
      .catch(() => null)
      .then((result) => {
        if (!isLatest()) return;
        listBusy = false;
        list = result ?? "error";
        // A page past the end (an old address): show the last one.
        if (result && result.operations.length === 0 && result.total > 0 && view.page > 1) go(changePage(view, Math.ceil(result.total / PAGE_SIZE)), true);
      });
  });

  const rows = $derived(list && list !== "error" ? list.operations : []);
  const total = $derived(list && list !== "error" ? list.total : 0);
  const pages = $derived(Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const filtered = $derived(activeFilterCount(view) > 0);
  const grouped = $derived(view.sort === "date" && !filtered);
  const hasBalance = $derived(list && list !== "error" ? list.hasRunningBalance && showsRunningBalance(view) : false);
  const groups = $derived(grouped ? groupByDay(rows, list && list !== "error" ? list.dayTotals : {}) : []);

  // ---- Dialog, toast, flash, announcements ----
  let dialog = $state<{ operation?: OperationRow } | null>(null);
  let toast = $state<ToastData | null>(null);
  let flashId = $state<string | null>(null);
  let announce = $state("");
  let pending = $state<Record<string, boolean>>({});
  let filtersOpen = $state(false);
  let searchInput = $state<HTMLInputElement>();

  function refresh() {
    balancesVersion++;
    listVersion++;
  }

  function flash(id: string) {
    flashId = id;
    setTimeout(() => flashId === id && (flashId = null), FLASH_MS);
  }

  const flow = operationFlow(
    { workspaceId: () => workspace.id, toast: (t) => (toast = t), flash, refresh, categoriesChanged: () => void loadCategories(), payeesChanged: () => void loadPayees() },
    () => ({
      saved: m.operation_saved(),
      deleted: m.operation_deleted(),
      undo: m.toast_undo(),
      deleteError: m.operation_delete_error(),
      restored: m.operation_restored(),
      restoredNoCategory: m.operation_restored_no_category(),
      restoredNoSubcategory: m.operation_restored_no_subcategory(),
      restoredNoPayee: m.operation_restored_no_payee(),
      restoredNoPayeeNamed: m.operation_restored_no_payee_named(),
      restoredNoPayeeCategory: m.operation_restored_no_payee_category(),
      restoredNoPayeeSubcategory: m.operation_restored_no_payee_subcategory(),
      restoredNoPayeeNamedCategory: m.operation_restored_no_payee_named_category(),
      restoredNoPayeeNamedSubcategory: m.operation_restored_no_payee_named_subcategory(),
      restoreError: m.operation_restore_error(),
    }),
  );
  const { saved, remove } = flow;

  async function point(row: OperationRow, next: boolean) {
    // A second click while the first request is out would send a second PATCH and mix the two answers.
    if (pending[row.id]) return;
    const live = rows.find((r) => r.id === row.id);
    if (!live) return;
    live.cleared = next;
    pending[row.id] = true;
    announce = m.operation_pointing_busy();
    let code: string | null = null;
    try {
      const out = await updateOperation(workspace.id, row.id, { cleared: next });
      if ("code" in out) code = out.code;
    } catch {
      code = "network";
    }
    delete pending[row.id];
    if (code) {
      const again = rows.find((r) => r.id === row.id);
      if (again) again.cleared = !next;
      announce = m.operation_pointing_error();
      toast = plainToast(m.operation_pointing_error());
      return;
    }
    announce = next ? m.operation_pointed({ description: operationText(row) }) : m.operation_unpointed({ description: operationText(row) });
    balancesVersion++;
  }

  function openRow(event: MouseEvent, row: OperationRow) {
    if ((event.target as HTMLElement).closest("input, button, a")) return;
    dialog = { operation: row };
  }

  // ---- Keyboard shortcuts (DESIGN.md) ----
  function rowElements() {
    return [...document.querySelectorAll<HTMLElement>("[data-op]")];
  }

  async function onkeydown(event: KeyboardEvent) {
    if (dialog || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (target.closest("input:not(.pointing-box), select, textarea, [contenteditable]")) return;
    const row = target.closest<HTMLElement>("[data-op]");
    const operation = row ? rows.find((r) => r.id === row.dataset.op) : undefined;
    const move = (step: number) => {
      const all = rowElements();
      const at = row ? all.indexOf(row) : -1;
      all[Math.min(all.length - 1, Math.max(0, at + step))]?.focus();
      event.preventDefault();
    };
    switch (event.key) {
      case "j":
        return move(1);
      case "k":
        return move(-1);
      case "ArrowDown":
        return target === document.body || target === row ? move(1) : undefined;
      case "ArrowUp":
        return target === document.body || target === row ? move(-1) : undefined;
      case "x":
      case " ":
        if (operation && (event.key === "x" || target === row)) {
          event.preventDefault();
          point(operation, !operation.cleared);
        }
        return;
      case "Enter":
        if (operation && target === row) dialog = { operation };
        return;
      case "Delete":
      case "Backspace":
        if (operation) {
          event.preventDefault();
          const next = rowElements()[rowElements().indexOf(row!) + 1];
          await remove(operation);
          await tick();
          next?.focus();
        }
        return;
      case "n":
        event.preventDefault();
        dialog = {};
        return;
      case "/":
        event.preventDefault();
        searchInput?.focus();
        return;
    }
  }

  onMount(() => {
    void loadCategories();
    void loadPayees();
    return () => clearTimeout(searchTimer);
  });

  const sortOptions: { value: string; label: () => string }[] = [
    { value: "date:desc", label: () => m.sort_date_desc() },
    { value: "date:asc", label: () => m.sort_date_asc() },
    { value: "description:asc", label: () => m.sort_description_asc() },
    { value: "description:desc", label: () => m.sort_description_desc() },
    { value: "amount:desc", label: () => m.sort_amount_desc() },
    { value: "amount:asc", label: () => m.sort_amount_asc() },
  ];

  const ariaSort = (...keys: SortKey[]) => (keys.includes(view.sort) ? (view.dir === "asc" ? "ascending" : "descending") : "none");
  const locale = $derived(currentLocale.value);
</script>

<svelte:window {onkeydown} {onpopstate} />

{#if accounts && accounts !== "error" && !account}
  <AccountNotFound workspaceId={workspace.id} />
{:else}
  <section class="mx-auto flex max-w-5xl flex-col gap-5" data-workspace={workspace.id} data-account={account?.name}>
    {#if accounts === "error"}
      <p role="alert" class="alert alert-danger">{m.accounts_error()}</p>
    {:else if !account}
      <p class="text-ink-muted" role="status">{m.accounts_loading()}</p>
    {:else}
      <div class="flex flex-wrap items-center gap-3">
        <span class="dot" style:background-color={swatchColor(account.color)} aria-hidden="true"></span>
        <h1 class="m-0 min-w-0 text-2xl">{account.name}</h1>
        <span class="font-mono text-xs tracking-[0.1em] text-ink-muted">{account.currency}</span>
        <button type="button" class="btn btn-primary ml-auto gap-3" onclick={() => (dialog = {})}>{m.operation_add()} <kbd class="kbd" aria-hidden="true">n</kbd></button>
      </div>

      <dl class="ticker" aria-label={m.account_balances_label()}>
        <div data-balance="balance">
          <dt class="label">{m.account_balance()}</dt>
          <dd><Amount value={account.balance} currency={account.currency} size="large" /></dd>
        </div>
        <div data-balance="cleared">
          <dt class="label">{m.account_cleared_balance()}</dt>
          <dd><Amount value={account.clearedBalance} currency={account.currency} size="large" /></dd>
        </div>
        <div data-balance="projected">
          <dt class="label"><label for="projection">{m.account_projected_balance()}</label></dt>
          <dd>
            {#if account.projectedBalance !== null}<Amount value={account.projectedBalance} currency={account.currency} size="large" />{/if}
            <select id="projection" class="input w-auto" bind:value={projection}>
              {#each PROJECTIONS as p (p)}<option value={p}>{p === "month" ? m.projection_month() : m.projection_year()}</option>{/each}
            </select>
            <span class="font-mono text-xs text-ink-muted">{formatDayShort(until, locale)}</span>
          </dd>
        </div>
      </dl>

      <div>
        <h2 class="label mb-3">{m.operations_title()}</h2>

        <!-- Command bar -->
        {#if !(list && list !== "error" && total === 0 && !filtered)}
          <div class="flex flex-wrap items-end gap-3">
            <div class="field-small min-w-[14rem] flex-1">
              <label class="label" for="operation-search">{m.operation_search_label()}</label>
              <input id="operation-search" class="input" type="search" placeholder={m.operation_search_placeholder()} bind:this={searchInput} bind:value={searchText} oninput={onsearch} autocomplete="off" />
            </div>
            <button type="button" class="btn btn-secondary filters-button" aria-expanded={filtersOpen} onclick={() => (filtersOpen = !filtersOpen)}>
              {m.operation_filters_button()}{filtered ? " •" : ""}
            </button>
            <div class="filters" class:open={filtersOpen}>
              <div class="field-small">
                <label class="label" for="filter-cleared">{m.operation_filter_cleared()}</label>
                <select id="filter-cleared" class="input" value={view.cleared} onchange={(e) => go(changeFilter(view, { cleared: e.currentTarget.value as View["cleared"] }))}>
                  <option value="all">{m.cleared_all()}</option>
                  <option value="yes">{m.cleared_yes()}</option>
                  <option value="no">{m.cleared_no()}</option>
                </select>
              </div>
              <div class="field-small">
                <label class="label" for="filter-direction">{m.operation_filter_direction()}</label>
                <select id="filter-direction" class="input" value={view.direction} onchange={(e) => go(changeFilter(view, { direction: e.currentTarget.value as View["direction"] }))}>
                  <option value="all">{m.direction_all()}</option>
                  <option value="in">{m.direction_in()}</option>
                  <option value="out">{m.direction_out()}</option>
                </select>
              </div>
              {#if categories && (categories.length > 0 || view.category)}
                {@const tree = categories}
                <div class="field-small">
                  <TokenFilter id="filter-category" label={m.catfilter_label()} placeholder={m.catfilter_all()} clearLabel={m.catfilter_clear()} listLabel={m.catfilter_list()}
                    token={categoryToken(view, tree, m.catfilter_none())}
                    options={(query) => categoryOptions(view, tree, { all: m.catfilter_all(), none: m.catfilter_none() }, query.trim() !== "", uncategorizedCount)}
                    onchoose={(o) => go(chooseCategory(view, o.value.category, o.value.subcategory))}
                    onclear={() => go(chooseCategory(view, ""))} />
                </div>
              {/if}
              {#if payees && (payees.length > 0 || view.payee)}
                {@const known = payees}
                <div class="field-small">
                  <TokenFilter id="filter-payee" label={m.payee_label()} placeholder={m.payeefilter_all()} clearLabel={m.payeefilter_clear()} listLabel={m.payeefilter_list()} mono
                    token={payeeToken(view, known, m.payeefilter_none())}
                    options={() => payeeOptions(view, known, { all: m.payeefilter_all(), none: m.payeefilter_none() }, noPayeeCount)}
                    onchoose={(o) => go(choosePayee(view, o.value))}
                    onclear={() => go(choosePayee(view, ""))} />
                </div>
              {/if}
              <div class="field-small">
                <label class="label" for="filter-from">{m.operation_filter_from()}</label>
                <input id="filter-from" class="input" type="date" value={view.from} max={view.to || undefined} onchange={(e) => go(changeFilter(view, { from: e.currentTarget.value }))} />
              </div>
              <div class="field-small">
                <label class="label" for="filter-to">{m.operation_filter_to()}</label>
                <input id="filter-to" class="input" type="date" value={view.to} min={view.from || undefined} onchange={(e) => go(changeFilter(view, { to: e.currentTarget.value }))} />
              </div>
              <div class="field-small">
                <label class="label" for="filter-sort">{m.operation_sort_label()}</label>
                <select id="filter-sort" class="input" value={sortValue} onchange={(e) => chooseSort(e.currentTarget.value)}>
                  {#each sortOptions as o (o.value)}<option value={o.value}>{o.label()}</option>{/each}
                </select>
              </div>
              {#if filtered}
                <button type="button" class="btn btn-secondary" onclick={() => go(clearFilters(view))}>{m.operation_filters_clear()}</button>
              {/if}
            </div>
          </div>
          <p class="mt-2 hidden font-mono text-xs text-ink-muted lg:block" aria-hidden="true">{m.operation_shortcuts()}</p>
        {/if}

        <!-- Table -->
        {#if list === null}
          <p class="mt-4 text-ink-muted" role="status">{m.operations_loading()}</p>
        {:else if list === "error"}
          <p role="alert" class="alert alert-danger mt-4">{m.operations_error()}</p>
        {:else if total === 0 && !filtered}
          <div class="mt-4 flex flex-col items-center gap-3 py-12 text-center" data-empty="operations">
            <p class="m-0 font-display text-lg font-medium text-ink">{m.operations_empty_title()}</p>
            <p class="m-0 text-ink-muted">{m.operations_empty_help()}</p>
            <button type="button" class="btn btn-primary" onclick={() => (dialog = {})}>{m.operation_add()}</button>
          </div>
        {:else if total === 0}
          <div class="mt-4 flex flex-col items-center gap-3 py-12 text-center" data-empty="filtered">
            <p class="m-0 font-display text-lg font-medium text-ink">{m.operations_nomatch_title()}</p>
            <p class="m-0 text-ink-muted">{m.operations_nomatch_help()}</p>
            <button type="button" class="btn btn-secondary" onclick={() => go(clearFilters(view))}>{m.operation_filters_clear()}</button>
          </div>
        {:else}
          <div class="jr-table mt-4" role="table" aria-label={m.operations_title()} aria-busy={listBusy ? "true" : undefined} data-balance={hasBalance}>
            <div class="jr-head label" role="row">
              <div role="columnheader"><span class="sr-only">{m.col_cleared()}</span></div>
              <div role="columnheader" aria-sort={ariaSort("date", "description")}>
                <button type="button" data-sorted={view.sort === "date" ? view.dir : undefined} onclick={() => go(sortBy(view, "date"))}>{m.col_date()}</button>
                <button type="button" data-sorted={view.sort === "description" ? view.dir : undefined} onclick={() => go(sortBy(view, "description"))}>{m.col_description()}</button>
              </div>
              <div role="columnheader" class="col-category">{m.catpick_label()}</div>
              <div role="columnheader" class="col-amount" aria-sort={ariaSort("amount")}>
                <button type="button" data-sorted={view.sort === "amount" ? view.dir : undefined} onclick={() => go(sortBy(view, "amount"))}>{m.col_amount()}</button>
              </div>
              {#if hasBalance}<div role="columnheader" class="col-balance">{m.col_balance()}</div>{/if}
            </div>

            {#snippet row(r: OperationRow)}
              {@const late = lateDays(r, today)}
              {@const thread = threadOf(r)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div role="row" class="jr-row" tabindex="-1" data-op={r.id} data-future={r.date > today ? "" : undefined}
                data-pending={pending[r.id] ? "" : undefined} data-flash={flashId === r.id ? "" : undefined}
                onclick={(e) => openRow(e, r)}>
                <div role="cell" class="jr-chk">
                  <PointingBox checked={r.cleared} busy={!!pending[r.id]} label={m.operation_pointing_label({ description: operationText(r) })} onchange={(next) => point(r, next)} />
                </div>
                <div role="cell" class="jr-desc">
                  {#if !grouped}<span class="jr-date" data-late={late > 0}>{formatDayShort(r.date, locale)}</span>{/if}
                  <button type="button" class="jr-link" class:thread={!!thread.payee} title={thread.title} onclick={() => (dialog = { operation: r })}><OperationText {thread} /></button>
                  {#if !grouped && r.date > today}<span class="jr-tag">{m.day_upcoming()}</span>{/if}
                  {#if late > 0}<span class="jr-tag" data-late="true"><span aria-hidden="true">{m.operation_late({ days: late })}</span><span class="sr-only">{m.operation_late_sr()}</span></span>{/if}
                </div>
                <div role="cell" class="jr-cat">
                  {#if markOfRow(r)}<CategoryMark mark={markOfRow(r)!} framed />{/if}
                </div>
                <div role="cell" class="jr-amt"><Amount value={r.amount} currency={r.currency} size="small" /></div>
                {#if hasBalance && r.runningBalance !== null}
                  <div role="cell" class="jr-bal"><Amount value={r.runningBalance} currency={r.currency} size="small" /></div>
                {/if}
              </div>
            {/snippet}

            {#if grouped}
              {#each groups as group (group.date + ":" + group.rows[0].id)}
                {@const tag = dayTag(group.date, today)}
                <div role="rowgroup">
                  <div role="row" class="jr-day">
                    <div role="rowheader" class="jr-day-title">
                      <span>{formatDayLong(group.date, locale)}</span>
                      {#if tag}<span class="jr-day-tag">{text(`day_${tag}`)}</span>{/if}
                    </div>
                    {#if group.total !== null}<span role="cell"><Amount value={group.total} currency={account.currency} size="small" /></span>{/if}
                  </div>
                  {#each group.rows as r (r.id)}{@render row(r)}{/each}
                </div>
              {/each}
            {:else}
              <div role="rowgroup">
                {#each rows as r (r.id)}{@render row(r)}{/each}
              </div>
            {/if}
          </div>

          {#if !hasBalance}<p class="mt-2 text-sm text-ink-muted" data-note="no-balance">{m.operations_balance_hidden()}</p>{/if}

          <nav class="pager" aria-label={m.pager_label()}>
            <span class="pager-count">{m.operations_range({ from: (view.page - 1) * PAGE_SIZE + 1, to: Math.min(view.page * PAGE_SIZE, total), total })}</span>
            <span class="pager-buttons">
              <button type="button" class="btn btn-secondary" disabled={view.page <= 1} aria-label={m.pager_prev()} onclick={() => setPage(view.page - 1)}>← <span class="pager-label ml-2">{m.pager_prev()}</span></button>
              <span>{m.operations_page({ page: view.page, pages })}</span>
              <button type="button" class="btn btn-secondary" disabled={view.page >= pages} aria-label={m.pager_next()} onclick={() => setPage(view.page + 1)}><span class="pager-label mr-2">{m.pager_next()}</span> →</button>
            </span>
          </nav>
        {/if}
      </div>
    {/if}

    <p class="sr-only" role="status" aria-live="polite">{announce}</p>
  </section>

  {#if dialog && accounts && accounts !== "error" && account}
    {#key dialog}
      <OperationDialog workspaceId={workspace.id} accounts={accounts.accounts} operation={dialog.operation} accountId={account.id} {today}
        bind:categories recent={recentFilings(rows, categories ?? [], { categoryId: null, subcategoryId: null }, 4)}
        bind:payees recentPayees={recentPayeeIds(rows, payees ?? [])}
        onsaved={saved} ondelete={remove} onclose={() => (dialog = null)} />
    {/key}
  {/if}
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} action={toast.action} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}
