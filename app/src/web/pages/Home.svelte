<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchAccountList, fetchOperations, setCleared, type CurrentUser, type WorkspaceSummary } from "../lib/api";
  import { sortAccounts, type AccountWithBalances, type CurrencyTotal } from "../lib/accounts";
  import {
    SECTION_LIMIT,
    applyCleared,
    dayLong,
    dayShort,
    endOfMonth,
    groupByDay,
    inRecent,
    inTodo,
    lateDays,
    needsRefill,
    recentQuery,
    relativeDay,
    todoQuery,
    type HomeOperation,
    type HomeSections,
    type Section,
  } from "../lib/dashboard";
  import { shownDayTotal } from "../lib/operation-groups";
  import { accountPath, accountsPath } from "../lib/routes";
  import { operationsFilterHref } from "../lib/operations-link";
  import { localToday } from "../lib/today";
  import { swatchColor } from "../lib/workspace-menu";
  import { latestOnly } from "../lib/latest";
  import { currentLocale } from "../lib/current-locale.svelte";
  import Amount from "../components/Amount.svelte";
  import { projectedIsApproximate, projectionStart } from "../lib/account-balances";
  import BudgetsDashboard from "../components/BudgetsDashboard.svelte";
  import DashboardBalance from "../components/DashboardBalance.svelte";
  import EmptyBox from "../components/EmptyBox.svelte";
  import SummaryTable from "../components/SummaryTable.svelte";
  import { parseSummaryNav, summaryNavSearch, type SummaryNav } from "../lib/summary-nav";
  import CategoryMark from "../components/CategoryMark.svelte";
  import OperationText from "../components/OperationText.svelte";
  import RecurMark from "../components/RecurMark.svelte";
  import { fetchPayees, type Payee } from "../lib/payees-api";
  import { recentPayeeIds } from "../lib/payee-picker";
  import { operationErrorKey, operationText, threadOf } from "../lib/operation-form";
  import { rowKind, transferSentence } from "../lib/transfer-row";
  import { markOfRow } from "../lib/category-mark";
  import PointingBox from "../components/PointingBox.svelte";
  import OperationDialog from "../components/OperationDialog.svelte";
  import AddOperationButton from "../components/AddOperationButton.svelte";
  import { shortcutAllowed } from "../lib/shortcut-guard";
  import Toast from "../components/Toast.svelte";
  import { FLASH_MS, operationFlow } from "../lib/operation-flow";
  import { transferErrorKey, transferFromRow, type TransferValues } from "../lib/transfer-form";
  import { confirmationAmount, confirmationBody, needsAmountConfirmation } from "../lib/estimated-pointing";
  import ConfirmAmountDialog from "../components/ConfirmAmountDialog.svelte";
  import { updateOperation } from "../lib/operations-api";
  import { updateTransfer } from "../lib/transfers-api";
  import { fetchCategories } from "../lib/categories-api";
  import type { CategoryNode } from "../lib/category-manage";
  import type { ToastData } from "../lib/toast";

  /** `oncreate` opens the account creation dialog (the empty state): it is given by the page that hosts the dialog, and does nothing until it exists. */
  let { user, workspace, addButton = true, reload = 0, oncreate = () => {}, onpayees = () => {}, oncategories = () => {}, onbudgets = () => {} }: {
    user: CurrentUser;
    workspace: WorkspaceSummary;
    /** The `addButton` preference: a floating add button on a phone. */
    addButton?: boolean;
    /** Changes whenever the accounts were modified elsewhere: the lists are fetched again, without the loading state. */
    reload?: number;
    oncreate?: () => void;
    /** How many payees there are (also after one is created from the selector): the header menu shows it. */
    onpayees?: (count: number) => void;
    /** How many categories there are, after the Budget form may have created one. */
    oncategories?: (count: number) => void;
    /** How many Budgets there are: the header menu shows it. */
    onbudgets?: (count: number) => void;
  } = $props();

  /** How long a pointed row stays in its section, with its annotation, before it moves. */
  const HOLD_MS = 1200;

  /** The day the person lives in; refreshed when the page gets the focus back after midnight. */
  let today = $state(localToday());

  /** `null` while loading, `"error"` when the request failed. */
  let loaded = $state<{ accounts: AccountWithBalances[]; totals: CurrencyTotal[] } | "error" | null>(null);
  let sections = $state<HomeSections | "error" | null>(null);
  /** A pointed row waiting to move: it keeps its place in its section for `HOLD_MS`. */
  let held = $state<{ op: HomeOperation; destination: "recent" | "todo" | "out" } | null>(null);
  let pending = $state<Record<string, true>>({});
  let flashId = $state<string | null>(null);
  let announcement = $state("");
  let toast = $state<{ message: string; action?: { label: string; run: () => void }; duration?: number } | null>(null);
  /** The transaction being edited in the dialog (the same dialog as on the account page). */
  let dialog = $state<{ operation?: HomeOperation; transfer?: TransferValues } | null>(null);
  /** The row the dialog was opened from (an operation or a side of a transfer): the focus goes back to it on closing. */
  let dialogRowId: string | null = null;
  let categories = $state<CategoryNode[] | null>(null);
  let payees = $state<Payee[] | null>(null);
  /** Bumped when an operation was saved or deleted: the Summary is fetched again. */
  let summaryTick = $state(0);
  /** The period, currency and accounts of the Summary live in the address (`?period=…&currency=…&account=…`): shareable, and the back button restores them. */
  let summaryNav = $state<SummaryNav>(parseSummaryNav(location.search));

  function goSummary(next: SummaryNav, replace = false) {
    summaryNav = next;
    history[replace ? "replaceState" : "pushState"](null, "", location.pathname + summaryNavSearch(next));
  }

  let shownWorkspace: string | null = null;
  const nextAccounts = latestOnly();
  const nextSections = latestOnly();
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  function loadAccounts(id: string, day: string) {
    // Answers can come back in any order, or fail: only the latest request counts.
    const isLatest = nextAccounts();
    return fetchAccountList(id, day, endOfMonth(day), projectionStart("month", day))
      .catch(() => null)
      .then((list) => {
        if (isLatest()) loaded = list ?? "error";
      });
  }

  async function loadSections(id: string, day: string) {
    const isLatest = nextSections();
    const [todo, recent] = await Promise.all([fetchOperations(id, todoQuery(day)), fetchOperations(id, recentQuery(day))]);
    if (isLatest()) sections = todo && recent ? { todo, recent } : "error";
  }

  $effect(() => {
    const id = workspace.id;
    const day = today;
    void reload;
    if (shownWorkspace !== id) {
      loaded = null;
      sections = null;
      payees = null;
      dropHold();
      toast = null;
    }
    shownWorkspace = id;
    loadAccounts(id, day);
    loadSections(id, day);
  });

  function refreshOnFocus() {
    const now = localToday();
    if (now !== today) today = now;
  }

  onDestroy(() => {
    clearTimeout(holdTimer);
    clearTimeout(flashTimer);
  });

  const accounts = $derived(loaded && loaded !== "error" ? sortAccounts(loaded.accounts) : []);
  const totals = $derived(loaded && loaded !== "error" ? loaded.totals : []);
  const locale = $derived(currentLocale.value);

  function dropHold() {
    clearTimeout(holdTimer);
    held = null;
  }

  /** Moves the held row to its section now, flashes it, and tops the sections up when they lost a row. */
  function flushHold() {
    if (!held || !sections || sections === "error") return dropHold();
    const { op, destination } = held;
    clearTimeout(holdTimer);
    held = null;
    const next = applyCleared(sections, op, today);
    sections = next;
    if (destination !== "out") {
      flashId = op.id;
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => (flashId = null), FLASH_MS);
    } else {
      toast = { message: m.home_toast_left(), action: { label: m.home_toast_undo(), run: () => undo(op) } };
    }
    topUp(next);
  }

  /** A section that lost a row shows the next one, so that it keeps its maximum. */
  function topUp(current: HomeSections) {
    const id = workspace.id;
    const day = today;
    for (const key of ["todo", "recent"] as const) {
      if (!needsRefill(current[key])) continue;
      fetchOperations(id, key === "todo" ? todoQuery(day) : recentQuery(day)).then((fresh) => {
        if (!fresh || workspace.id !== id || today !== day || !sections || sections === "error" || held) return;
        // Only replace a section that is still short: an answer older than a later pointing is dropped.
        if (needsRefill(sections[key])) sections = { ...sections, [key]: fresh };
      });
    }
  }

  const sentenceTexts = {
    merged: (p: { from: string; to: string }) => m.xfer_row_merged(p),
    to: (p: { account: string }) => m.xfer_row_to(p),
    from: (p: { account: string }) => m.xfer_row_from(p),
  };
  /** What a row is called in a sentence (pointing, announcements): a transfer by its description or its accounts. */
  const rowText = (row: HomeOperation) => (row.transfer ? transferSentence({ ...row, transfer: row.transfer }, sentenceTexts) : operationText(row));

  const destinationOf = (op: HomeOperation): "recent" | "todo" | "out" =>
    inRecent(op, today) ? "recent" : inTodo(op, today) ? "todo" : "out";

  /** Points a row: a transfer has one pointing for both sides, written on the transfer (its sides refuse a change of their own). */
  async function setRowCleared(id: string, row: HomeOperation, next: boolean): Promise<HomeOperation | null> {
    if (!row.transfer) return setCleared(id, row.id, next);
    const out = await updateTransfer(id, row.transfer.id, { cleared: next });
    return "code" in out ? null : { ...row, cleared: next, estimated: next ? false : row.estimated };
  }

  /** The estimated row whose pointing waits for the amount to be confirmed (`ConfirmAmountDialog`). */
  let confirming = $state<HomeOperation | null>(null);

  /** A row that was saved as pointed: it holds its place in its section for a moment, with its annotation, then moves. */
  function settle(id: string, row: HomeOperation, saved: HomeOperation) {
    // Pointing another row ends the wait of the previous one at once.
    flushHold();
    const op: HomeOperation = { ...row, ...saved, cleared: saved.cleared };
    held = { op, destination: destinationOf(op) };
    announcement = (saved.cleared ? m.home_cleared_done : m.home_cleared_undone)({ description: rowText(row) });
    loadAccounts(id, today);
    holdTimer = setTimeout(flushHold, HOLD_MS);
  }

  /** Confirms the amount of an estimated row and points it in one write; null when saved, else the message to show. */
  async function confirmPointing(row: HomeOperation, entered: number): Promise<string | null> {
    const id = workspace.id;
    const body = confirmationBody(confirmationAmount(row.amount, !!row.transfer), entered);
    const out = row.transfer ? await updateTransfer(id, row.transfer.id, body) : await updateOperation(id, row.id, body);
    if ("code" in out) return (m as unknown as Record<string, () => string>)[(row.transfer ? transferErrorKey(out.code) : operationErrorKey(out.code)).key]();
    if (workspace.id !== id) return null;
    const stored = "operation" in out ? out.operation : null;
    // A transfer answers with its common fields: the row keeps its side's sign.
    const amount = stored ? stored.amount : row.amount < 0 ? -entered : entered;
    settle(id, row, { ...row, amount, cleared: true, estimated: false });
    summaryTick += 1;
    toast = { message: m.estimated_confirmed() };
    return null;
  }

  async function toggle(row: HomeOperation, next: boolean) {
    if (pending[row.id]) return;
    if (needsAmountConfirmation(row, next)) {
      confirming = row;
      return;
    }
    const id = workspace.id;
    pending = { ...pending, [row.id]: true };
    announcement = m.home_clearing();
    const saved = await setRowCleared(id, row, next);
    const { [row.id]: _done, ...rest } = pending;
    pending = rest;
    if (workspace.id !== id) return;
    if (!saved) {
      // The row stays as it was.
      announcement = "";
      toast = { message: m.home_clear_error() };
      return;
    }
    settle(id, row, saved);
  }

  /** The "Cleared" toast's action: puts the operation back among the ones to clear. */
  async function undo(op: HomeOperation) {
    const id = workspace.id;
    const saved = await setRowCleared(id, op, false);
    if (workspace.id !== id) return;
    if (!saved) {
      toast = { message: m.home_clear_error() };
      return;
    }
    announcement = m.home_cleared_undone({ description: rowText(op) });
    loadAccounts(id, today);
    loadSections(id, today);
  }

  function flash(id: string) {
    flashId = id;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (flashId = null), FLASH_MS);
  }

  /** Reloads both sections and the balances at once: a saved edit never waits for the hold of a pointing. */
  function refresh() {
    summaryTick += 1;
    loadAccounts(workspace.id, today);
    loadSections(workspace.id, today);
  }

  const flow = operationFlow(
    { workspaceId: () => workspace.id, toast: (t: ToastData) => (toast = t), flash, refresh, categoriesChanged: () => void loadCategories(), payeesChanged: () => void loadPayees() },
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

  async function loadCategories() {
    const tree = (await fetchCategories(workspace.id).catch(() => null))?.categories ?? null;
    if (tree) categories = tree;
  }

  function budgetCreated(name: string) {
    toast = { message: m.budget_toast_created({ name }) };
    refresh();
    budgetFormClosed();
  }

  /** The Budget form can create a category: the transaction form and the menu are told. */
  function budgetFormClosed() {
    categories = null;
    fetchCategories(workspace.id).then((tree) => tree && oncategories(tree.categories.length)).catch(() => undefined);
  }

  $effect(() => {
    if (payees) onpayees(payees.length);
  });

  async function loadPayees() {
    const fresh = await fetchPayees(workspace.id).catch(() => null);
    if (fresh) payees = fresh;
  }

  /** A pointing still in its hold ends as if the hold were over, then the dialog opens. */
  function edit(row: HomeOperation) {
    if (!loaded || loaded === "error") return;
    if (held) flushHold();
    dialogRowId = row.id;
    dialog = row.transfer ? { transfer: transferFromRow({ ...row, transfer: row.transfer }) } : { operation: row };
  }

  /** The new transaction dialog opens on the first account as listed; with no account there is nothing to add to. */
  function add() {
    if (!accounts.length || dialog) return;
    if (held) flushHold();
    dialogRowId = null;
    dialog = {};
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== "n" || !shortcutAllowed(event)) return;
    event.preventDefault();
    add();
  }

  /** The row of a click anywhere outside its controls opens the dialog like its description button. */
  function openRow(event: MouseEvent, row: HomeOperation) {
    if ((event.target as HTMLElement).closest("input, button, a")) return;
    edit(row);
  }

  /** The dialog goes away: the focus goes back to the description button of the row, when it is still listed. */
  async function closeDialog() {
    const id = dialogRowId;
    dialog = null;
    dialogRowId = null;
    await tick();
    if (id) document.querySelector<HTMLElement>(`[data-op="${id}"] .op-link`)?.focus();
  }

  const noteOf = (destination: "recent" | "todo" | "out") =>
    destination === "recent" ? m.home_moves_recent() : destination === "todo" ? m.home_moves_back() : m.home_moves_out();

  const relativeLabel = (day: string) => {
    const rel = relativeDay(day, today);
    return rel === "today" ? m.home_day_today() : rel === "yesterday" ? m.home_day_yesterday() : rel === "tomorrow" ? m.home_day_tomorrow() : rel === "upcoming" ? m.home_day_upcoming() : null;
  };
</script>

<svelte:window onfocus={refreshOnFocus} {onkeydown} onpopstate={() => (summaryNav = parseSummaryNav(location.search))} />

{#snippet operationList(section: Section, titleId: string)}
  <div role="table" class="op-table" aria-labelledby={titleId}>
    {#each groupByDay(section.rows, section.rows.length < section.total) as group (group.date)}
      {@const lateMax = Math.max(0, ...group.rows.map((r) => lateDays(r, today)))}
      {@const late = lateMax > 0}
      {@const rel = relativeLabel(group.date)}
      {@const total = shownDayTotal(group.total, group.rows.map((r) => r.amount))}
      <div role="rowgroup">
        <div role="row" class="op-day" data-late={late}>
          <span role="rowheader"><span class="op-day-date">{dayLong(group.date, locale)}</span>{#if rel}<span class="op-tag">{rel}</span>{/if}{#if late}<span class="op-tag op-tag-late">{m.home_late_tag({ days: lateMax })}</span><span class="sr-only">{m.home_late_sr()}</span>{/if}</span>
          {#if total !== null}
            <span role="cell"><Amount value={total} currency={group.rows[0].currency} size="small" kind="day-total" /></span>
          {/if}
        </div>
        {#each group.rows as row (row.id)}
          {@const isHeld = held?.op.id === row.id}
          {@const checked = isHeld ? held!.op.cleared : row.cleared}
          {@const thread = threadOf(row)}
          {@const kind = rowKind(row)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div role="row" class="op-row" tabindex="-1" data-op={row.id} data-held={isHeld} data-flash={flashId === row.id} onclick={(e) => openRow(e, row)}>
            <div role="cell" class="op-chk">
              <PointingBox
                {checked}
                busy={!!pending[row.id]}
                label={(row.estimated ? m.home_operation_cleared_label_estimated : m.home_operation_cleared_label)({ description: rowText(row), date: dayShort(row.date, locale) })}
                onchange={(next) => toggle(row, next)}
              />
            </div>
            <div role="cell" class="op-desc">
              {#if kind.kind === "operation"}
                <button type="button" class="op-link op-text" class:thread={!!thread.payee} title={thread.title} onclick={() => edit(row)}><OperationText {thread} recurring={row.scheduleId ? { exception: !!row.exception } : null} /></button>
              {:else}
                <!-- A merged row is the source side: its account is the source, the counterpart the target. A transfer: its description (or "Virement") for the merged row; "Virement vers X" / "depuis X" for a side alone. -->
                {@const label = kind.kind === "side" ? sentenceTexts[kind.direction]({ account: kind.counterpart.name }) : (row.description?.trim() || m.xfer_row_label())}
                <button type="button" class="op-link op-text thread" title={rowText(row)} onclick={() => edit(row)}><span class="thread-p" data-solo={kind.kind === "side" && row.description?.trim() ? undefined : ""}>{label}</span>{#if kind.kind === "side" && row.description?.trim()}<span class="thread-sep" aria-hidden="true">·</span><span class="thread-d">{row.description}</span>{/if}{#if row.scheduleId}<RecurMark exception={!!row.exception} />{/if}</button>
              {/if}
              {#if kind.kind === "merged"}
                <span class="op-acct op-acct-merged">
                  <a href={accountPath(workspace.id, row.accountId)} class="op-acct-link"><span class="dot" style:background-color={swatchColor(kind.from.color)} aria-hidden="true"></span>{kind.from.name}</a>
                  <span aria-hidden="true">→</span>
                  <a href={accountPath(workspace.id, row.transfer!.counterpartAccountId)} class="op-acct-link"><span class="dot" style:background-color={swatchColor(kind.to.color)} aria-hidden="true"></span>{kind.to.name}</a>
                  <span class="sr-only">{m.xfer_row_merged_sr({ from: kind.from.name, to: kind.to.name })}</span>
                </span>
              {:else}
                <a class="op-acct" href={accountPath(workspace.id, row.accountId)}>
                  <span class="dot" style:background-color={swatchColor(row.accountColor)} aria-hidden="true"></span>{row.accountName}
                </a>
              {/if}
              {#if isHeld}<span class="op-note" role="status">{noteOf(held!.destination)}</span>{/if}
            </div>
            <div role="cell" class="op-cat">
              {#if markOfRow(row)}<CategoryMark mark={markOfRow(row)!} framed />{/if}
            </div>
            <div role="cell" class="op-amt"><Amount value={row.amount} currency={row.currency} size="small" neutral={kind.kind === "merged"} estimated={row.estimated === true} /></div>
          </div>
        {/each}
      </div>
    {/each}
  </div>
{/snippet}

{#snippet listSection(key: "todo" | "recent", title: string, help: string, empty: string, seeAll: string, seeAllLabel: string)}
  {@const id = `home-${key}-title`}
  <section aria-labelledby={id} data-section={key} class="panel">
    <div class="home-sechead">
      <h2 {id} class="label">{title}</h2>
      <span class="home-tail">
        {#if sections && sections !== "error"}
          {@const s = sections[key]}
          <span class="home-count" data-count>{s.total > SECTION_LIMIT && s.total > s.rows.length ? m.home_count_of({ shown: s.rows.length, total: s.total }) : s.total}</span>
        {/if}
        <a class="panel-manage" href={seeAll} aria-label={seeAllLabel}>{m.panel_see_all()}</a>
      </span>
    </div>
    <p class="home-help">{help}</p>
    {#if sections === null}
      <p class="text-ink-muted" role="status">{m.home_lists_loading()}</p>
    {:else if sections === "error"}
      <p role="alert" class="alert alert-danger">{m.home_lists_error()}</p>
    {:else if sections[key].rows.length === 0}
      <p class="op-none">{empty}</p>
    {:else}
      {@render operationList(sections[key], id)}
    {/if}
  </section>
{/snippet}

<section class="flex flex-col gap-5" data-workspace={workspace.id}>
  <div class="flex flex-wrap items-end gap-3">
    <div class="min-w-0">
      <p class="label flex items-center gap-3"><span class="section-no">01</span>{m.app_name()}</p>
      <h1 class="mt-4 text-3xl">{m.home_greeting({ name: user.name })}</h1>
    </div>
    {#if accounts.length > 0}<AddOperationButton onclick={add} floating={addButton} />{/if}
  </div>

  {#if accounts.length > 0}
    <DashboardBalance workspaceId={workspace.id} {accounts} {today} refreshKey={reload + summaryTick} />
  {/if}

  <div class="home-grid">
  <div class="home-col">
  <section aria-labelledby="accounts-title" class="panel">
    <div class="panel-head">
      <h2 id="accounts-title" class="label">{m.accounts_title()}</h2>
      <a class="panel-manage" href={accountsPath(workspace.id)} aria-label={m.accounts_manage_aria()}>{m.panel_manage()}</a>
    </div>
    {#if loaded === null}
      <p class="text-ink-muted" role="status">{m.accounts_loading()}</p>
    {:else if loaded === "error"}
      <p role="alert" class="alert alert-danger">{m.accounts_error()}</p>
    {:else if accounts.length === 0}
      <div data-empty="accounts">
        <EmptyBox mark="accounts" title={m.account_empty_title()}>
          <p>{m.account_empty_text()}</p>
          <button type="button" class="btn btn-primary" onclick={oncreate}>{m.accounts_create()}</button>
        </EmptyBox>
      </div>
    {:else}
      <div class="acct-wrap">
      <ul class="acct-cards" aria-label={m.accounts_title()}>
        {#each accounts as a (a.id)}
          <li class="acct-card" data-account={a.name}>
            <div class="acct-card-head">
              <span class="dot" style:background-color={swatchColor(a.color)} aria-hidden="true"></span>
              <a class="acct-link" href={accountPath(workspace.id, a.id)}>{a.name}</a>
              <span class="acct-cur">{a.currency}</span>
            </div>
            <Amount value={a.balance} currency={a.currency} size="large" kind="balance" />
            {#if a.projectedBalance !== null}
              <p class="acct-proj"><span>{m.home_projected_eom()}</span> <Amount value={a.projectedBalance} currency={a.currency} size="small" kind="balance" approximate={projectedIsApproximate(a)} /></p>
            {/if}
            {#if a.periodNet != null}
              <p class="acct-proj" data-net="month"><span>{m.home_net_month()}</span> <Amount value={a.periodNet} currency={a.currency} size="small" /></p>
            {/if}
          </li>
        {/each}
      </ul>
      </div>
      <div class="mt-6 flex flex-col gap-2" data-totals>
        <h3 class="label">{m.accounts_totals()}</h3>
        <dl class="acct-ticker">
          {#each totals as t (t.currency)}
            <div role="group" aria-label={t.currency}>
              <dt class="acct-cur">{t.currency}</dt>
              <dd>
                <Amount value={t.balance} currency={t.currency} size="large" kind="balance" />
                {#if t.projectedBalance !== undefined}
                  <span class="acct-proj"><span>{m.home_projected_eom()}</span> <Amount value={t.projectedBalance} currency={t.currency} size="small" kind="balance" approximate={projectedIsApproximate(t)} /></span>
                {/if}
                {#if t.periodNet !== undefined}
                  <span class="acct-proj" data-net="month"><span>{m.home_net_month()}</span> <Amount value={t.periodNet} currency={t.currency} size="small" /></span>
                {/if}
              </dd>
            </div>
          {/each}
        </dl>
      </div>
      {#if accounts.some(projectedIsApproximate) || totals.some(projectedIsApproximate)}
        <p class="mt-3 mb-0 text-xs text-ink-muted" data-note="approximate-balance">{m.estimated_balance_note()}</p>
      {/if}
    {/if}
  </section>

  <BudgetsDashboard workspaceId={workspace.id} {today} reload={reload + summaryTick} accounts={loaded === null || loaded === "error" ? loaded : loaded.accounts}
    onretry={() => loadAccounts(workspace.id, today)} oncount={onbudgets} oncreated={budgetCreated} onformclosed={budgetFormClosed} />

  </div>
  <div class="home-col">
  {@render listSection("todo", m.home_todo_title(), m.home_todo_help(), m.home_todo_empty(), operationsFilterHref(workspace.id, { cleared: "no", sort: "date", dir: "asc" }), m.home_todo_see_all_aria())}
  {@render listSection("recent", m.home_recent_title(), m.home_recent_help(), m.home_recent_empty(), operationsFilterHref(workspace.id, { cleared: "yes", sort: "date", dir: "desc" }), m.home_recent_see_all_aria())}
  {#if sections && sections !== "error" && [...sections.todo.rows, ...sections.recent.rows].some((r) => r.estimated === true)}
    <p class="mb-0 text-xs text-ink-muted" data-note="estimated-legend"><span class="estimated-legend-sample">{m.estimated_legend_sample()}</span>{m.estimated_legend_text()}</p>
  {/if}
  </div>
  </div>

  {#if accounts.length > 0}
    <SummaryTable workspaceId={workspace.id} nav={summaryNav} accounts={loaded && loaded !== "error" ? loaded.accounts : null} onnav={goSummary} {today} refreshKey={reload + summaryTick} />
  {/if}

  <p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</section>

{#if dialog && loaded && loaded !== "error"}
  {#key dialog}
    <OperationDialog workspaceId={workspace.id} accounts={loaded.accounts} operation={dialog.operation} transfer={dialog.transfer} accountId={dialog.operation?.accountId ?? accounts[0].id} {today}
      bind:categories bind:payees recentPayees={recentPayeeIds(sections && sections !== "error" ? [...sections.recent.rows, ...sections.todo.rows] : [], payees ?? [])} onsaved={flow.saved} ondelete={flow.remove} ontransfersaved={flow.transferSaved} ontransferdeleted={flow.transferDeleted} onclose={closeDialog} />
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
  {#key toast}
    <Toast message={toast.message} action={toast.action} duration={toast.duration ?? (toast.action ? 8000 : 3500)} onclose={() => (toast = null)} />
  {/key}
{/if}
