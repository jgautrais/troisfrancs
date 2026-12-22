<script lang="ts">
  import DateInput from "./DateInput.svelte";
  import SelectMenu from "./SelectMenu.svelte";
  import { onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { parseAccountPeriod } from "../lib/summary-nav";
  import { withPeriod } from "../lib/account-chart";
  import type { WorkspaceSummary } from "../lib/api";
  import type { AccountWithBalances } from "../lib/accounts";
  import {
    PAGE_SIZE,
    NO_CATEGORY,
    NO_PAYEE,
    activeFilterCount,
    defaultOperationsTo,
    defaultView,
    isDefaultView,
    groupsByDay,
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
  import { accountFilterOptions, accountFilterTokens } from "../lib/account-filter";
  import { clearAccounts, toggleAccount, chooseCurrency, currenciesOf, defaultNewAccountId, reconcileScopeFilters } from "../lib/operations-scope";
  import { formatDayLong, formatDayShort } from "../lib/day-format";
  import { dayTag, groupByDay, lateDays, shownDayTotal } from "../lib/operation-groups";
  import { FLASH_MS, operationFlow } from "../lib/operation-flow";
  import { transferErrorKey, transferFromRow, type TransferValues } from "../lib/transfer-form";
  import { fetchCategories } from "../lib/categories-api";
  import type { CategoryNode } from "../lib/category-manage";
  import { categoryOptions, categoryToken, reconcileCategoryFilter } from "../lib/category-filter";
  import { fetchPayeeList, type Payee } from "../lib/payees-api";
  import { payeeOptions, payeeToken, reconcilePayeeFilter } from "../lib/payee-filter";
  import { recentPayeeIds } from "../lib/payee-picker";
  import { operationErrorKey, operationText, threadOf } from "../lib/operation-form";
  import { rowKind, transferSentence } from "../lib/transfer-row";
  import { transferListFlow } from "../lib/transfer-flow";
  import { updateTransfer } from "../lib/transfers-api";
  import { confirmationAmount, confirmationBody, needsAmountConfirmation } from "../lib/estimated-pointing";
  import ConfirmAmountDialog from "./ConfirmAmountDialog.svelte";
  import { markOfRow } from "../lib/category-mark";
  import { recentFilings } from "../lib/category-picker";
  import { fetchOperationPage, updateOperation, type OperationPage, type OperationRow } from "../lib/operations-api";
  import { budgetLineAmount, budgetLineName, mergeItems, type BudgetLine, type ListItem } from "../lib/budget-lines";
  import { deleteBudget, fetchBudgets, reviseBudget } from "../lib/budgets-api";
  import { budgetErrorKey, monthOf } from "../lib/budgets-page";
  import BudgetDeleteDialog from "./BudgetDeleteDialog.svelte";
  import type { Budget } from "../lib/budgets-page";
  import { formatAmount } from "../../shared/money";
  import { plainToast, type ToastData } from "../lib/toast";
  import { latestOnly } from "../lib/latest";
  import { localToday } from "../lib/today";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { swatchColor } from "../lib/workspace-menu";
  import Amount from "../components/Amount.svelte";
  import TokenFilter from "../components/TokenFilter.svelte";
  import OperationText from "../components/OperationText.svelte";
  import RecurMark from "../components/RecurMark.svelte";
  import CategoryMark from "../components/CategoryMark.svelte";
  import OperationDialog from "../components/OperationDialog.svelte";
  import AddOperationButton from "../components/AddOperationButton.svelte";
  import { shortcutAllowed } from "../lib/shortcut-guard";
  import PointingBox from "../components/PointingBox.svelte";
  import BudgetMark from "../components/BudgetMark.svelte";
  import BudgetDialog from "../components/BudgetDialog.svelte";
  import Toast from "../components/Toast.svelte";

  /**
   * The table of operations, its filters, sort and pagination (the view lives in the address) and the dialog to edit them.
   * With an `accountId` it is the page of that account (running balance, no account column); without, it covers all the
   * accounts of the workspace (account column, account and currency filters, no running balance).
   * `oncount` tells the header menu how many categories there are (also after one is created from the selector), so it never counts them again.
   * `onchanged` tells the page that an operation was added, edited, pointed or deleted: its balances are stale.
   */
  let {
    workspace,
    accounts,
    accountId,
    oncount,
    onpayees = () => {},
    onchanged = () => {},
    modified = $bindable(false),
    displayReset,
  }: {
    workspace: WorkspaceSummary;
    accounts: AccountWithBalances[];
    accountId?: string;
    oncount: (count: number) => void;
    onpayees?: (count: number) => void;
    onchanged?: () => void;
    /** True while the view (or the search text) differs from the default one: the page offers to reset it. */
    modified?: boolean;
    /** The page resets more than the list (the account page: projection too): its button replaces "Clear filters", shown only while `visible`. */
    displayReset?: { visible: boolean; onreset: () => void };
  } = $props();

  const portfolio = $derived(accountId === undefined);
  const currencies = $derived(currenciesOf(accounts));

  /** Opens the dialog to add an operation (the button of the page header). */
  export function add() {
    dialog = {};
  }

  const today = localToday();
  const text = (key: string, params?: Record<string, string | number>) =>
    (m as unknown as Record<string, (p?: Record<string, string | number>) => string>)[key](params);

  // ---- The view lives in the address ----
  // The page never changes between one account and all of them while the component lives.
  // The pages of operations, all of them or one account's, open on an upper date: the end of next month.
  const defaultTo = defaultOperationsTo(today);
  // svelte-ignore state_referenced_locally
  const initialView = parseView(location.search, { portfolio: accountId === undefined, defaultTo });
  let view = $state<View>(initialView);
  let searchText = $state(initialView.q);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  function go(next: View, replace = false) {
    view = next;
    // The chart of the Account page keeps its own `period` in the same address.
    history[replace ? "replaceState" : "pushState"](null, "", location.pathname + withPeriod(viewSearch(next, { defaultTo }), parseAccountPeriod(location.search)));
  }

  /** Back to the default view: no filter, newest first, page 1, up to the end of next month. */
  export function reset() {
    clearTimeout(searchTimer);
    searchText = "";
    go(defaultView(defaultTo));
  }
  $effect(() => {
    modified = !isDefaultView(view, defaultTo) || searchText !== "";
  });

  function onpopstate() {
    view = parseView(location.search, { portfolio, defaultTo });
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
  let listVersion = $state(0);
  let list = $state<OperationPage | "error" | null>(null);
  let listBusy = $state(false);
  /** The list is empty even without its upper date: the page offers to add the first transaction rather than to clear a filter. */
  let noOperationsAtAll = $state(false);
  const nextList = latestOnly();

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

  // An address naming an account or a currency this portfolio does not have: the filter goes, silently.
  $effect(() => {
    if (!portfolio) return;
    const fixed = reconcileScopeFilters(view, accounts);
    if (fixed !== view) go(fixed, true);
  });

  $effect(() => {
    const id = workspace.id;
    const query = apiQuery(accountId, view, today);
    void listVersion;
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
        // Nothing before the default upper date: does anything exist beyond it? If not, this is an empty list, not a filtered one.
        noOperationsAtAll = false;
        if (result && result.total === 0 && view.to !== "" && activeFilterCount({ ...view, to: "" }) === 0) {
          fetchOperationPage(id, apiQuery(accountId, { ...view, to: "" }, today))
            .then((all) => {
              if (isLatest() && all?.total === 0) noOperationsAtAll = true;
            })
            .catch(() => {});
        }
      });
  });

  const rows = $derived(list && list !== "error" ? list.operations : []);
  const total = $derived(list && list !== "error" ? list.total : 0);
  const pages = $derived(Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const filtered = $derived(activeFilterCount(view) > 0);
  const empty = $derived(total === 0 && (!filtered || noOperationsAtAll));
  const grouped = $derived(groupsByDay(view));
  const hasBalance = $derived(!portfolio && list && list !== "error" ? list.hasRunningBalance && showsRunningBalance(view) : false);
  /** The account of a new operation: the one of the page, else the one filtered on, else the first of the chosen currency. */
  const newOperationAccountId = $derived(accountId ?? defaultNewAccountId(view, accounts));
  /** An estimated row is on the page: the legend explains the italics. */
  const hasEstimated = $derived(rows.some((r) => r.estimated === true));
  /** The "Budget remaining" lines of the page, placed among the rows. */
  const lines = $derived(list && list !== "error" ? list.budgetLines : []);
  const items = $derived(mergeItems(rows, lines));
  const groups = $derived(grouped ? groupByDay(items, list && list !== "error" ? list.dayTotals : {}) : []);

  // ---- Dialog, toast, flash, announcements ----
  let dialog = $state<{ operation?: OperationRow; transfer?: TransferValues; startStep?: "delete" } | null>(null);
  let toast = $state<ToastData | null>(null);
  let flashId = $state<string | null>(null);
  let announce = $state("");
  let pending = $state<Record<string, boolean>>({});
  /** The Budget a "Budget remaining" line opens, in its edit dialog; `opener` takes the focus back. */
  let budgetDialog = $state<{ budget: Budget; opener: HTMLElement | null } | null>(null);
  let budgetDeleting = $state<{ budget: Budget; name: string; opener: HTMLElement | null } | null>(null);
  let filtersOpen = $state(false);
  let searchInput = $state<HTMLInputElement>();

  function refresh() {
    listVersion++;
    onchanged();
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
      transferSaved: m.transfer_saved(),
      repeatCreated: (count: number) => (count === 1 ? m.recur_toast_created_one() : m.recur_toast_created_many({ count })),
      transferDeleted: m.transfer_deleted(),
      seeRecurrences: m.recur_see_all(),
      occurrencesDeleted: (count: number) => (count === 1 ? m.recur_toast_deleted_one() : m.recur_toast_deleted_many({ count })),
    }),
  );
  const { saved, remove } = flow;
  const transferFlow = transferListFlow(
    { workspaceId: () => workspace.id, toast: (t) => (toast = t), flash, refresh },
    () => ({
      deleted: m.xfer_list_deleted(),
      undo: m.toast_undo(),
      deleteError: m.xfer_list_delete_error(),
      restored: m.xfer_list_restored(),
      restoreError: m.xfer_list_restore_error(),
    }),
  );
  const sentenceTexts = {
    merged: (p: { from: string; to: string }) => m.xfer_row_merged(p),
    to: (p: { account: string }) => m.xfer_row_to(p),
    from: (p: { account: string }) => m.xfer_row_from(p),
  };
  /** What a row is called in a sentence (pointing, announcements). */
  const rowText = (row: OperationRow) => (row.transfer ? transferSentence(row, sentenceTexts) : operationText(row));
  /** Deletes a row: a transfer goes whole (both sides), an operation alone. */
  const removeRow = (row: OperationRow) => (row.transfer ? transferFlow.remove({ ...row, transfer: row.transfer }) : remove(row));

  /** The estimated row whose pointing waits for the amount to be confirmed (the step of `ConfirmAmountDialog`). */
  let confirming = $state<OperationRow | null>(null);

  /** Confirms the amount of an estimated row and points it in one write; null when saved, else the message to show. */
  async function confirmPointing(row: OperationRow, entered: number): Promise<string | null> {
    const body = confirmationBody(confirmationAmount(row.amount, !!row.transfer), entered);
    const out = row.transfer ? await updateTransfer(workspace.id, row.transfer.id, body) : await updateOperation(workspace.id, row.id, body);
    if ("code" in out) return text((row.transfer ? transferErrorKey(out.code) : operationErrorKey(out.code)).key);
    announce = m.estimated_confirmed();
    toast = plainToast(m.estimated_confirmed());
    refresh();
    return null;
  }

  async function point(row: OperationRow, next: boolean) {
    if (needsAmountConfirmation(row, next)) {
      if (!pending[row.id]) confirming = row;
      return;
    }
    // A second click while the first request is out would send a second PATCH and mix the two answers.
    if (pending[row.id]) return;
    const live = rows.find((r) => r.id === row.id);
    if (!live) return;
    live.cleared = next;
    pending[row.id] = true;
    announce = m.operation_pointing_busy();
    let code: string | null = null;
    try {
      // A transfer has one pointing for both sides, written on the transfer (its sides refuse a change of their own).
      const out = row.transfer ? await updateTransfer(workspace.id, row.transfer.id, { cleared: next }) : await updateOperation(workspace.id, row.id, { cleared: next });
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
    announce = next ? m.operation_pointed({ description: rowText(row) }) : m.operation_unpointed({ description: rowText(row) });
    onchanged();
  }

  /** The dialog of a row: a side of a transfer opens the whole transfer, any other row its operation. */
  const dialogFor = (row: OperationRow) => (row.transfer ? { transfer: transferFromRow({ ...row, transfer: row.transfer }) } : { operation: row });

  function openRow(event: MouseEvent, row: OperationRow) {
    if ((event.target as HTMLElement).closest("input, button, a")) return;
    dialog = dialogFor(row);
  }

  /** A "Budget remaining" line opens its Budget (never an operation): the Budget is read when needed, as the dialog edits the whole history. */
  async function openBudget(line: BudgetLine, opener: HTMLElement | null) {
    const budget = (await fetchBudgets(workspace.id).catch(() => null))?.find((b) => b.id === line.budgetId);
    if (!budget || !categories) {
      toast = plainToast(m.budget_line_open_error());
      return;
    }
    budgetDialog = { budget, opener };
  }

  function openLine(event: MouseEvent, line: BudgetLine) {
    if ((event.target as HTMLElement).closest("input, button, a")) return;
    void openBudget(line, event.currentTarget as HTMLElement);
  }

  function closeBudget() {
    const opener = budgetDialog?.opener;
    budgetDialog = null;
    if (opener && document.contains(opener)) opener.focus();
  }

  /** The delete confirmation of the Budget dialog: "Turn off" or delete, then the list is read again. */
  function askDelete(budget: Budget) {
    const line = lines.find((l) => l.budgetId === budget.id);
    budgetDeleting = { budget, name: line ? budgetLineName(line) : "", opener: budgetDialog?.opener ?? null };
  }

  function closeDelete() {
    const opener = budgetDeleting?.opener;
    budgetDeleting = null;
    if (opener && document.contains(opener)) opener.focus();
  }

  async function deactivateBudget(budget: Budget): Promise<string | null> {
    const month = budget.startMonth > monthOf(today) ? budget.startMonth : monthOf(today);
    const out = await reviseBudget(workspace.id, budget.id, { month, active: false, today });
    if ("code" in out) return budgetErrorKey(out.code).key;
    budgetDeleting = null;
    refresh();
    return null;
  }

  async function removeBudget(budget: Budget): Promise<string | null> {
    const code = await deleteBudget(workspace.id, budget.id);
    if (code && code !== "budget_not_found") return budgetErrorKey(code).key;
    budgetDeleting = null;
    refresh();
    return null;
  }

  const lineText = (line: BudgetLine) => {
    const params = { name: budgetLineName(line), remaining: formatAmount(line.remainder, locale, line.currency), limit: formatAmount(line.limit, locale, line.currency) };
    return line.period === "year" ? m.budget_line_text_year(params) : m.budget_line_text(params);
  };

  // ---- Keyboard shortcuts (DESIGN.md) ----
  function rowElements() {
    return [...document.querySelectorAll<HTMLElement>("[data-op]")];
  }

  async function onkeydown(event: KeyboardEvent) {
    if (dialog || !shortcutAllowed(event)) return;
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-op]");
    const operation = row ? rows.find((r) => r.id === row.dataset.op) : undefined;
    const line = row ? lines.find((l) => l.id === row.dataset.op) : undefined;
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
        if (operation && target === row) dialog = dialogFor(operation);
        else if (line && target === row) void openBudget(line, row);
        return;
      case "Delete":
      case "Backspace":
        if (operation?.scheduleId) {
          // An occurrence (a recurring transfer included) is deleted through its scope: the dialog opens on that step.
          event.preventDefault();
          dialog = { ...dialogFor(operation), startStep: "delete" };
          return;
        }
        if (operation) {
          event.preventDefault();
          const next = rowElements()[rowElements().indexOf(row!) + 1];
          await removeRow(operation);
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

{#snippet resetButton(onreset: () => void)}
  <button type="button" class="btn btn-secondary" data-testid="reset-display" aria-label={m.account_reset_aria()} onclick={onreset}>{m.account_reset()}</button>
{/snippet}

<div>
  {#if !portfolio}<h2 class="label mb-3">{m.operations_title()}</h2>{/if}

  <!-- Command bar -->
  {#if !(list && list !== "error" && empty)}
    <div class="flex flex-wrap items-end gap-3">
      <div class="field-small min-w-[14rem] flex-1">
        <label class="label" for="operation-search">{m.operation_search_label()}</label>
        <input id="operation-search" class="input" type="search" placeholder={m.operation_search_placeholder()} bind:this={searchInput} bind:value={searchText} oninput={onsearch} autocomplete="off" />
      </div>
      <button type="button" class="btn btn-secondary filters-button" aria-expanded={filtersOpen} onclick={() => (filtersOpen = !filtersOpen)}>
        {m.operation_filters_button()}{filtered ? " •" : ""}
      </button>
      <div class="filters" class:open={filtersOpen}>
        {#if portfolio && accounts.length > 1}
          <div class="field-small">
            <TokenFilter id="filter-account" label={m.operation_filter_account()} placeholder={m.filter_account_all()} clearLabel={m.accfilter_clear()} listLabel={m.accfilter_list()}
              multiple tokens={accountFilterTokens(view, accounts)} removeLabel={(t) => m.accfilter_remove({ name: t.label })}
              options={() => accountFilterOptions(view, accounts, m.filter_account_all())}
              onchoose={(o) => go(o.kind === "all" ? clearAccounts(view) : toggleAccount(view, o.value))}
              onremove={(t) => go(toggleAccount(view, t.id))}
              onclear={() => go(clearAccounts(view))} />
          </div>
        {/if}
        {#if portfolio && currencies.length > 1}
          <div class="field-small">
            <span class="label" id="filter-currency-label">{m.operation_filter_currency()}</span>
            <SelectMenu id="filter-currency" labelledBy="filter-currency-label" label={m.operation_filter_currency()} value={view.currency} options={[{ value: "", label: m.filter_currency_all() }, ...currencies.map((c) => ({ value: c, label: c }))]} onchange={(v) => go(chooseCurrency(view, v, accounts))} />
          </div>
        {/if}
        <div class="field-small">
          <span class="label" id="filter-cleared-label">{m.operation_filter_cleared()}</span>
          <SelectMenu id="filter-cleared" labelledBy="filter-cleared-label" label={m.operation_filter_cleared()} value={view.cleared} options={[{ value: "all", label: m.cleared_all() }, { value: "yes", label: m.cleared_yes() }, { value: "no", label: m.cleared_no() }]} onchange={(v) => go(changeFilter(view, { cleared: v as View["cleared"] }))} />
        </div>
        <button type="button" class="btn btn-secondary" aria-pressed={view.estimated} data-testid="filter-estimated" onclick={() => go(changeFilter(view, { estimated: !view.estimated }))}>
          {#if view.estimated}<span aria-hidden="true" class="mr-1">✓</span>{/if}{m.operation_filter_estimated()}
        </button>
        <div class="field-small">
          <span class="label" id="filter-direction-label">{m.operation_filter_direction()}</span>
          <SelectMenu id="filter-direction" labelledBy="filter-direction-label" label={m.operation_filter_direction()} value={view.direction} options={[{ value: "all", label: m.direction_all() }, { value: "in", label: m.direction_in() }, { value: "out", label: m.direction_out() }]} onchange={(v) => go(changeFilter(view, { direction: v as View["direction"] }))} />
        </div>
        {#if portfolio}
          <div class="field-small">
            <span class="label" id="filter-type-label">{m.xfer_filter_type()}</span>
            <SelectMenu id="filter-type" labelledBy="filter-type-label" label={m.xfer_filter_type()} value={view.type} options={[{ value: "all", label: m.xfer_type_all() }, { value: "operation", label: m.xfer_type_operation() }, { value: "transfer", label: m.xfer_type_transfer() }]} onchange={(v) => go(changeFilter(view, { type: v as View["type"] }))} />
          </div>
        {/if}
        {#if categories && (categories.length > 0 || view.category)}
          {@const tree = categories}
          <div class="field-small">
            <TokenFilter id="filter-category" label={m.catfilter_label()} placeholder={m.catfilter_all()} clearLabel={m.catfilter_clear()} listLabel={m.catfilter_list()}
              token={categoryToken(view, tree, m.catfilter_none(), m.catfilter_no_subcategory())}
              options={(query) => categoryOptions(view, tree, { all: m.catfilter_all(), none: m.catfilter_none(), noSubcategory: m.catfilter_no_subcategory() }, query.trim() !== "", uncategorizedCount)}
              onchoose={(o) => go(chooseCategory(view, o.value.category, o.value.subcategory))}
              onclear={() => go(chooseCategory(view, ""))} />
          </div>
        {/if}
        {#if payees && (payees.length > 0 || view.payee)}
          {@const known = payees}
          <div class="field-small">
            <TokenFilter id="filter-payee" label={m.payee_label()} placeholder={m.payeefilter_all()} clearLabel={m.payeefilter_clear()} listLabel={m.payeefilter_list()}
              token={payeeToken(view, known, m.payeefilter_none())}
              options={() => payeeOptions(view, known, { all: m.payeefilter_all(), none: m.payeefilter_none() }, noPayeeCount)}
              onchoose={(o) => go(choosePayee(view, o.value))}
              onclear={() => go(choosePayee(view, ""))} />
          </div>
        {/if}
        <div class="field-small">
          <label class="label" for="filter-from">{m.operation_filter_from()}</label>
          <DateInput id="filter-from" value={view.from} max={view.to || undefined} onchange={(e) => go(changeFilter(view, { from: e.currentTarget.value }))} />
        </div>
        <div class="field-small">
          <label class="label" for="filter-to">{m.operation_filter_to()}</label>
          <DateInput id="filter-to" value={view.to} min={view.from || undefined} onchange={(e) => go(changeFilter(view, { to: e.currentTarget.value }))} />
        </div>
        <div class="field-small">
          <span class="label" id="filter-sort-label">{m.operation_sort_label()}</span>
          <SelectMenu id="filter-sort" labelledBy="filter-sort-label" label={m.operation_sort_label()} value={sortValue} options={sortOptions.map((o) => ({ value: o.value, label: o.label() }))} onchange={chooseSort} />
        </div>
        {#if displayReset}
          {#if displayReset.visible}{@render resetButton(displayReset.onreset)}{/if}
        {:else if filtered}
          <button type="button" class="btn btn-secondary" onclick={() => go(clearFilters(view))}>{m.operation_filters_clear()}</button>
        {/if}
      </div>
    </div>
    <p class="mt-2 hidden font-mono text-xs text-ink-muted lg:block" aria-hidden="true">{m.operation_shortcuts()}</p>
  {/if}

  {#if lines.length > 0}
    <p class="mt-2 text-xs text-ink-muted" data-note="budget-line-legend"><span class="estimated-legend-sample budget-legend-sample"><BudgetMark /></span>{m.budget_line_legend_text()}</p>
  {/if}

  {#if hasEstimated}
    <p class="mt-2 text-xs text-ink-muted" data-note="estimated-legend"><span class="estimated-legend-sample">{m.estimated_legend_sample()}</span>{m.estimated_legend_text()}</p>
  {/if}

  <!-- Table -->
  {#if list === null}
    <p class="mt-4 text-ink-muted" role="status">{m.operations_loading()}</p>
  {:else if list === "error"}
    <p role="alert" class="alert alert-danger mt-4">{m.operations_error()}</p>
  {:else if empty}
    <div class="mt-4 flex flex-col items-center gap-3 py-12 text-center" data-empty="operations">
      <p class="m-0 font-display text-lg font-medium text-ink">{portfolio ? m.operations_all_empty_title() : m.operations_empty_title()}</p>
      <p class="m-0 text-ink-muted">{portfolio ? m.operations_all_empty_help() : m.operations_empty_help()}</p>
      {#if accounts.length > 0}<button type="button" class="btn btn-primary" onclick={() => (dialog = {})}>{m.operation_add()}</button>{/if}
    </div>
  {:else if total === 0}
    <div class="mt-4 flex flex-col items-center gap-3 py-12 text-center" data-empty="filtered">
      {#if view.estimated}
        <p class="m-0 font-display text-lg font-medium text-ink">{m.operations_estimated_empty_title()}</p>
        <p class="m-0 text-ink-muted">{m.operations_estimated_empty_help()}</p>
      {:else}
        <p class="m-0 font-display text-lg font-medium text-ink">{m.operations_nomatch_title()}</p>
        <p class="m-0 text-ink-muted">{m.operations_nomatch_help()}</p>
      {/if}
      {#if displayReset}
        {@render resetButton(displayReset.onreset)}
      {:else}
        <button type="button" class="btn btn-secondary" onclick={() => go(clearFilters(view))}>{m.operation_filters_clear()}</button>
      {/if}
    </div>
  {:else}
    <div class="jr-table mt-4" role="table" aria-label={portfolio ? m.operations_page_title() : m.operations_title()} aria-busy={listBusy ? "true" : undefined} data-balance={hasBalance} data-scope={portfolio ? "all" : undefined}>
      <div class="jr-head label" role="row">
        <div role="columnheader"><span class="sr-only">{m.col_cleared()}</span></div>
        <div role="columnheader" aria-sort={ariaSort("date", "description")}>
          <button type="button" data-sorted={view.sort === "date" ? view.dir : undefined} onclick={() => go(sortBy(view, "date"))}>{m.col_date()}</button>
          <button type="button" data-sorted={view.sort === "description" ? view.dir : undefined} onclick={() => go(sortBy(view, "description"))}>{m.col_description()}</button>
        </div>
        <div role="columnheader" class="col-category">{m.catpick_label()}</div>
      {#if portfolio}<div role="columnheader" class="col-account">{m.col_account()}</div>{/if}
        <div role="columnheader" class="col-amount" aria-sort={ariaSort("amount")}>
          <button type="button" data-sorted={view.sort === "amount" ? view.dir : undefined} onclick={() => go(sortBy(view, "amount"))}>{m.col_amount()}</button>
        </div>
        {#if hasBalance}<div role="columnheader" class="col-balance">{m.col_balance()}</div>{/if}
      </div>

      {#snippet row(r: OperationRow)}
        {@const late = lateDays(r, today)}
        {@const thread = threadOf(r)}
        {@const kind = rowKind(r)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div role="row" class="jr-row" tabindex="-1" data-op={r.id} data-future={r.date > today ? "" : undefined}
          data-pending={pending[r.id] ? "" : undefined} data-flash={flashId === r.id ? "" : undefined}
          onclick={(e) => openRow(e, r)}>
          <div role="cell" class="jr-chk">
            <PointingBox checked={r.cleared} busy={!!pending[r.id]} label={r.estimated ? m.operation_pointing_label_estimated({ description: rowText(r) }) : m.operation_pointing_label({ description: rowText(r) })} onchange={(next) => point(r, next)} />
          </div>
          <div role="cell" class="jr-desc">
            {#if !grouped}<span class="jr-date" data-late={late > 0}>{formatDayShort(r.date, locale)}</span>{/if}
            {#if kind.kind === "operation"}
              <button type="button" class="jr-link" class:thread={!!thread.payee} title={thread.title} onclick={() => (dialog = dialogFor(r))}><OperationText {thread} recurring={r.scheduleId ? { exception: !!r.exception } : null} /></button>
            {:else}
              <!-- A transfer: "Virement vers X" / "Virement depuis X" for a side alone, its description (or "Virement") for the merged row, whose accounts are in the account cell. -->
              {@const label = kind.kind === "side" ? sentenceTexts[kind.direction]({ account: kind.counterpart.name }) : (r.description?.trim() || m.xfer_row_label())}
              <button type="button" class="jr-link thread" title={transferSentence(r, sentenceTexts)} onclick={() => (dialog = dialogFor(r))}>
                <span class="thread-p" data-solo={kind.kind === "side" && r.description?.trim() ? undefined : ""}>{label}</span>{#if kind.kind === "side" && r.description?.trim()}<span class="thread-sep" aria-hidden="true">·</span><span class="thread-d">{r.description}</span>{/if}{#if r.scheduleId}<RecurMark exception={!!r.exception} />{/if}
              </button>
            {/if}
            {#if !grouped && r.date > today}<span class="jr-tag">{m.day_upcoming()}</span>{/if}
            {#if late > 0}<span class="jr-tag" data-late="true"><span aria-hidden="true">{m.operation_late({ days: late })}</span><span class="sr-only">{m.operation_late_sr()}</span></span>{/if}
          </div>
          <div role="cell" class="jr-cat" data-transfer={r.transfer ? "" : undefined}>
            {#if r.transfer}<span class="jr-dash" aria-hidden="true" title={m.xfer_row_no_category()}>–</span>
            {:else if markOfRow(r)}<CategoryMark mark={markOfRow(r)!} framed />{/if}
          </div>
          {#if portfolio}
            {#if kind.kind === "merged"}
              <div role="cell" class="jr-acc jr-acc-merged" title={m.xfer_row_merged({ from: kind.from.name, to: kind.to.name })}>
                <span aria-hidden="true">{kind.from.name}</span> <span aria-hidden="true">→ {kind.to.name}</span>
                <span class="sr-only">{m.xfer_row_merged_sr({ from: kind.from.name, to: kind.to.name })}</span>
              </div>
            {:else}
              <div role="cell" class="jr-acc" title={r.accountName}>
                <span class="dot" style:background-color={swatchColor(r.accountColor)} aria-hidden="true"></span>
                <span class="truncate">{r.accountName}</span>
              </div>
            {/if}
          {/if}
          <div role="cell" class="jr-amt"><Amount value={r.amount} currency={r.currency} size="small" neutral={kind.kind === "merged"} estimated={r.estimated === true} /></div>
          {#if hasBalance && r.runningBalance !== null}
            <div role="cell" class="jr-bal"><Amount value={r.runningBalance} currency={r.currency} size="small" kind="balance" /></div>
          {/if}
        </div>
      {/snippet}

      {#snippet budgetRow(l: BudgetLine)}
        {@const label = lineText(l)}
        {@const dayText = formatDayLong(l.date, locale, today)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div role="row" class="jr-row" tabindex="-1" data-op={l.id} data-budget-line={l.budgetId} data-future={l.date > today ? "" : undefined} onclick={(e) => openLine(e, l)}>
          <div role="cell" class="jr-chk"><span class="budget-box" aria-hidden="true"><BudgetMark /></span></div>
          <div role="cell" class="jr-desc">
            {#if !grouped}<span class="jr-date">{formatDayShort(l.date, locale)}</span>{/if}
            <button type="button" class="jr-link budget-line-text" aria-label={m.budget_line_sr({ text: label, date: dayText })} onclick={(e) => void openBudget(l, e.currentTarget)}>{label}</button>
            <span class="jr-tag" aria-hidden="true">{m.budget_line_tag()}</span>
          </div>
          <div role="cell" class="jr-cat">{#if markOfRow(l)}<CategoryMark mark={markOfRow(l)!} framed />{/if}</div>
          {#if portfolio}
            <div role="cell" class="jr-acc" title={l.accountName}>
              <span class="dot" style:background-color={swatchColor(l.accountColor)} aria-hidden="true"></span>
              <span class="truncate">{l.accountName}</span>
            </div>
          {/if}
          <div role="cell" class="jr-amt"><Amount value={budgetLineAmount(l)} currency={l.currency} size="small" budget /></div>
          {#if hasBalance && l.balance !== null}
            <div role="cell" class="jr-bal"><Amount value={l.balance} currency={l.currency} size="small" kind="balance" budget /></div>
          {/if}
        </div>
      {/snippet}

      {#snippet item(i: ListItem)}
        {#if i.line}{@render budgetRow(i.line)}{:else if i.row}{@render row(i.row)}{/if}
      {/snippet}

      {#if grouped}
        {#each groups as group (group.date + ":" + group.rows[0].id)}
          {@const tag = dayTag(group.date, today)}
          {@const total = shownDayTotal(group.total, group.rows.map((i) => (i.line ? budgetLineAmount(i.line) : i.row!.amount)))}
          <div role="rowgroup">
            <div role="row" class="jr-day">
              <div role="rowheader" class="jr-day-title">
                <span>{formatDayLong(group.date, locale, today)}</span>
                {#if tag}<span class="jr-day-tag">{text(`day_${tag}`)}</span>{/if}
              </div>
              {#if total !== null}<span role="cell" class="jr-day-total"><Amount value={total} currency={group.rows[0].currency} size="small" kind="day-total" /></span>{/if}
            </div>
            {#each group.rows as i (i.id)}{@render item(i)}{/each}
          </div>
        {/each}
      {:else}
        <div role="rowgroup">
          {#each items as i (i.id)}{@render item(i)}{/each}
        </div>
      {/if}
    </div>

    {#if !hasBalance && !portfolio}<p class="mt-2 text-sm text-ink-muted" data-note="no-balance">{m.operations_balance_hidden()}</p>{/if}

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

<p class="sr-only" role="status" aria-live="polite">{announce}</p>

{#if dialog}
  {#key dialog}
    <OperationDialog workspaceId={workspace.id} {accounts} operation={dialog.operation} startStep={dialog.startStep} transfer={dialog.transfer} transferSourceId={accountId ?? ""} accountId={newOperationAccountId} {today}
      bind:categories recent={recentFilings(rows, categories ?? [], { categoryId: null, subcategoryId: null }, 4)}
      bind:payees recentPayees={recentPayeeIds(rows, payees ?? [])}
      onsaved={saved} ondelete={remove} ontransfersaved={flow.transferSaved} ontransferdeleted={flow.transferDeleted} onclose={() => (dialog = null)} />
  {/key}
{/if}

{#if budgetDialog && categories}
  {#key budgetDialog}
    <BudgetDialog workspaceId={workspace.id} budget={budgetDialog.budget} {categories} {accounts} {today} onsaved={() => refresh()} onremove={askDelete} onclose={closeBudget} />
  {/key}
{/if}

{#if budgetDeleting}
  {#key budgetDeleting}
    <BudgetDeleteDialog name={budgetDeleting.name} inactive={false} ondeactivate={() => deactivateBudget(budgetDeleting!.budget)} onconfirm={() => removeBudget(budgetDeleting!.budget)} onclose={closeDelete} />
  {/key}
{/if}

{#if confirming}
  {#key confirming.id}
    {@const row = confirming}
    <ConfirmAmountDialog description={rowText(row)} amount={confirmationAmount(row.amount, !!row.transfer)} currency={row.currency} unsigned={!!row.transfer}
      onconfirm={(entered) => confirmPointing(row, entered)} onclose={() => (confirming = null)} />
  {/key}
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} action={toast.action} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}
