<script lang="ts">
  import { flushSync, onDestroy, onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchAccountList, fetchOperations, setCleared, type CurrentUser, type WorkspaceSummary } from "../lib/api";
  import { sortAccounts, type AccountWithBalances, type CurrencyTotal } from "../lib/accounts";
  import {
    dayLong,
    dayShort,
    endOfMonth,
    groupByDay,
    isMoved,
    keepInPlace,
    lateDays,
    movedRows,
    recentQuery,
    relativeDay,
    sectionCount,
    todoQuery,
    updateRow,
    type HomeOperation,
    type HomeSections,
    type Section,
    type SectionKey,
  } from "../lib/dashboard";
  import { shownDayTotal } from "../lib/operation-groups";
  import { accountPath, accountsPath } from "../lib/routes";
  import { operationsFilterHref } from "../lib/operations-link";
  import { localToday } from "../lib/today";
  import { swatchColor } from "../lib/workspace-menu";
  import { latestOnly } from "../lib/latest";
  import { pointingQueue } from "../lib/pointing-queue";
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
  import { offerRecentRows, onDataChanged, wrote } from "../lib/app-events";
  import { flowTexts } from "../components/flow-texts";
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
  let { user, workspace, oncreate = () => {}, onpayees = () => {}, oncategories = () => {}, onbudgets = () => {} }: {
    user: CurrentUser;
    workspace: WorkspaceSummary;
    oncreate?: () => void;
    /** How many payees there are (also after one is created from the selector): the navigation shows it. */
    onpayees?: (count: number) => void;
    /** How many categories there are, after the Budget form may have created one. */
    oncategories?: (count: number) => void;
    /** How many Budgets there are: the navigation shows it. */
    onbudgets?: (count: number) => void;
  } = $props();

  /** The day the person lives in; refreshed when the page gets the focus back after midnight. */
  let today = $state(localToday());

  /** `null` while loading, `"error"` when the request failed. */
  let loaded = $state<{ accounts: AccountWithBalances[]; totals: CurrencyTotal[] } | "error" | null>(null);
  let sections = $state<HomeSections | "error" | null>(null);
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
  const pointing = pointingQueue();
  /** The largest page the list accepts. */
  const DAY_PAGE = 50;
  /** The next lists replace everything (page opened, another day or workspace): no row keeps its former section. */
  let startOver = true;
  /** The new date of a row saved in the dialog, to find it again when neither list answers it any more. */
  const savedDates = new Map<string, string>();
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  function loadAccounts(id: string, day: string) {
    // Answers can come back in any order, or fail: only the latest request counts.
    const isLatest = nextAccounts();
    return fetchAccountList(id, day, endOfMonth(day), projectionStart("month", day))
      .catch(() => null)
      .then((list) => {
        if (isLatest()) steady(() => (loaded = list ?? "error"));
      });
  }

  /** The row last (un)pointed here: it must not move on screen. */
  let touchedId: string | null = null;

  /**
   * Makes a change of the page without moving that row under the finger: what sits above the lists on a phone (the
   * balances, the "≈" note) can change height once a pointing is saved. Not left to scroll anchoring, which not every browser has.
   */
  function steady(change: () => void) {
    const row = touchedId ? document.querySelector(`[data-op="${touchedId}"]`) : null;
    const before = row?.getBoundingClientRect();
    if (!row || !before || before.bottom < 0 || before.top > innerHeight) return change();
    change();
    flushSync();
    if (row.isConnected) scrollBy({ top: row.getBoundingClientRect().top - before.top, behavior: "instant" });
  }

  async function loadSections(id: string, day: string) {
    const isLatest = nextSections();
    for (;;) {
      // Lists read while a pointing is being saved could show the former state: wait, and read again after a click.
      await pointing.idle();
      if (!isLatest()) return;
      const version = pointing.version;
      const [todo, recent] = await Promise.all([fetchOperations(id, todoQuery(day)), fetchOperations(id, recentQuery(day))]);
      const previous = !startOver && sections && sections !== "error" ? sections : null;
      const found = previous && todo && recent ? await findMoved(id, previous, [...todo.rows, ...recent.rows]) : [];
      if (!isLatest()) return;
      if (pointing.version !== version) continue;
      if (!todo || !recent) sections = "error";
      else sections = previous ? keepInPlace(previous, { todo, recent }, found) : { todo, recent };
      startOver = false;
      savedDates.clear();
      return;
    }
  }

  /** The rows kept in place that neither list answers (pointed late, or moved in time): read from their day. */
  async function findMoved(id: string, previous: HomeSections, fresh: HomeOperation[]): Promise<HomeOperation[]> {
    const listed = new Set(fresh.map((o) => o.id));
    const missing = movedRows(previous).filter((o) => !listed.has(o.id));
    const dayOf = (o: HomeOperation) => savedDates.get(o.id) ?? o.date;
    const lists = await Promise.all(
      [...new Set(missing.map(dayOf))].map(async (day) => {
        const rows: HomeOperation[] = [];
        for (let page = 1; ; page++) {
          const list = await fetchOperations(id, `from=${day}&to=${day}&page=${page}&pageSize=${DAY_PAGE}`);
          // A day that cannot be read keeps its rows as they were: better than taking them for deleted.
          if (!list) return missing.filter((o) => dayOf(o) === day);
          rows.push(...list.rows);
          if (rows.length >= list.total || list.rows.length === 0) return rows;
        }
      }),
    );
    return lists.flat();
  }

  $effect(() => {
    const id = workspace.id;
    const day = today;
    if (shownWorkspace !== id) {
      loaded = null;
      sections = null;
      payees = null;
      toast = null;
    }
    shownWorkspace = id;
    startOver = true;
    touchedId = null;
    loadAccounts(id, day);
    loadSections(id, day);
  });

  function refreshOnFocus() {
    const now = localToday();
    if (now !== today) today = now;
  }

  onDestroy(() => {
    clearTimeout(flashTimer);
  });

  const accounts = $derived(loaded && loaded !== "error" ? sortAccounts(loaded.accounts) : []);
  const totals = $derived(loaded && loaded !== "error" ? loaded.totals : []);
  const locale = $derived(currentLocale.value);

  const sentenceTexts = {
    merged: (p: { from: string; to: string }) => m.xfer_row_merged(p),
    to: (p: { account: string }) => m.xfer_row_to(p),
    from: (p: { account: string }) => m.xfer_row_from(p),
  };
  /** What a row is called in a sentence (pointing, announcements): a transfer by its description or its accounts. */
  const rowText = (row: HomeOperation) => (row.transfer ? transferSentence({ ...row, transfer: row.transfer }, sentenceTexts) : operationText(row));

  /** Points a row: a transfer has one pointing for both sides, written on the transfer (its sides refuse a change of their own). */
  async function setRowCleared(id: string, row: HomeOperation, next: boolean): Promise<boolean> {
    if (!row.transfer) return !!(await setCleared(id, row.id, next));
    return !("code" in (await updateTransfer(id, row.transfer.id, { cleared: next })));
  }

  /** The estimated row whose pointing waits for the amount to be confirmed (`ConfirmAmountDialog`). */
  let confirming = $state<HomeOperation | null>(null);

  /** Changes a row where it stands: it never leaves its section on its own. */
  function apply(id: string, patch: Partial<HomeOperation>) {
    touchedId = id;
    steady(() => {
      if (sections && sections !== "error") sections = updateRow(sections, id, patch, today);
    });
  }

  /** The balances follow a saved pointing. */
  function balancesChanged(id: string) {
    loadAccounts(id, today);
    wrote();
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
    pointing.touch();
    apply(row.id, { amount, cleared: true, estimated: false });
    announcement = m.home_cleared_done({ description: rowText(row) });
    balancesChanged(id);
    summaryTick += 1;
    toast = { message: m.estimated_confirmed() };
    return null;
  }

  /** The box answers at once; the writes of one row follow each other, so that the last click is what gets saved. */
  function toggle(row: HomeOperation, next: boolean) {
    if (needsAmountConfirmation(row, next)) {
      confirming = row;
      return;
    }
    const id = workspace.id;
    apply(row.id, { cleared: next });
    announcement = m.home_clearing();
    void pointing.point(row.id, next, {
      send: (value) => setRowCleared(id, row, value),
      saved: (value) => {
        if (workspace.id !== id) return;
        announcement = (value ? m.home_cleared_done : m.home_cleared_undone)({ description: rowText(row) });
        balancesChanged(id);
      },
      failed: (value) => {
        if (workspace.id !== id) return;
        apply(row.id, { cleared: value });
        announcement = "";
        toast = { message: m.home_clear_error() };
      },
    });
  }

  function flash(id: string) {
    flashId = id;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (flashId = null), FLASH_MS);
  }

  /** Reads the lists and the balances again; the rows (un)pointed here keep their place. */
  function refresh() {
    summaryTick += 1;
    loadAccounts(workspace.id, today);
    loadSections(workspace.id, today);
  }

  const flow = operationFlow(
    { workspaceId: () => workspace.id, toast: (t: ToastData) => (toast = t), flash, refresh: () => (wrote(), refresh()), categoriesChanged: () => void loadCategories(), payeesChanged: () => void loadPayees() },
    flowTexts,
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

  /** The dialog opens once no pointing is being saved, so that it cannot send a stale one back. */
  async function edit(clicked: HomeOperation) {
    if (!loaded || loaded === "error") return;
    await pointing.idle();
    const row = sections && sections !== "error" ? [...sections.todo.rows, ...sections.recent.rows].find((o) => o.id === clicked.id) : undefined;
    if (!row) return;
    dialogRowId = row.id;
    dialog = row.transfer ? { transfer: transferFromRow({ ...row, transfer: row.transfer }) } : { operation: row };
  }

  onMount(() => {
    const stops = [
      onDataChanged(({ flash: id }) => {
        if (id) flash(id);
        // The edit dialog reads them again: a category or a payee may be new.
        categories = null;
        payees = null;
        refresh();
      }),
      offerRecentRows(() => ({ filings: [], payees: sections && sections !== "error" ? [...sections.recent.rows, ...sections.todo.rows] : [] })),
    ];
    return () => stops.forEach((stop) => stop());
  });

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

  const relativeLabel = (day: string) => {
    const rel = relativeDay(day, today);
    return rel === "today" ? m.home_day_today() : rel === "yesterday" ? m.home_day_yesterday() : rel === "tomorrow" ? m.home_day_tomorrow() : rel === "upcoming" ? m.home_day_upcoming() : null;
  };
</script>

<svelte:window onfocus={refreshOnFocus} onpopstate={() => (summaryNav = parseSummaryNav(location.search))} />

{#snippet operationList(key: SectionKey, section: Section, truncated: boolean, titleId: string)}
  <div role="table" class="op-table" aria-labelledby={titleId}>
    {#each groupByDay(section.rows, truncated, section.cut) as group (group.date)}
      {@const lateNow = Math.max(0, ...group.rows.map((r) => lateDays(r, today)))}
      <!-- A day that was late when the page was opened keeps the room of its tag once pointed: no row may move. -->
      {@const lateMax = lateNow || (key === "todo" ? Math.max(0, ...group.rows.map((r) => lateDays({ ...r, cleared: false }, today))) : 0)}
      {@const late = lateNow > 0}
      {@const rel = relativeLabel(group.date)}
      {@const total = shownDayTotal(group.total, group.rows.map((r) => r.amount))}
      <div role="rowgroup">
        <div role="row" class="op-day" data-late={late}>
          <span role="rowheader"><span class="op-day-date">{dayLong(group.date, locale)}</span>{#if rel}<span class="op-tag">{rel}</span>{/if}{#if lateMax > 0}<span class="op-tag op-tag-late" class:invisible={!late}>{m.home_late_tag({ days: lateMax })}</span>{#if late}<span class="sr-only">{m.home_late_sr()}</span>{/if}{/if}</span>
          {#if total !== null}
            <span role="cell"><Amount value={total} currency={group.rows[0].currency} size="small" kind="day-total" /></span>
          {/if}
        </div>
        {#each group.rows as row (row.id)}
          {@const thread = threadOf(row)}
          {@const kind = rowKind(row)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div role="row" class="op-row" tabindex="-1" data-op={row.id} data-moved={isMoved(key, row)} data-flash={flashId === row.id} onclick={(e) => openRow(e, row)}>
            <div role="cell" class="op-chk">
              <PointingBox
                checked={row.cleared}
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
          {@const count = sectionCount(sections, key, today)}
          <span class="home-count" data-count>{count.hidden > 0 ? m.home_count_of({ shown: count.shown, total: count.total }) : count.total}</span>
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
      <!-- Not said when the only rows of the section are kept in the other one; its room stays. -->
      <p class="op-none" class:invisible={sections[key].total > 0}>{empty}</p>
    {:else}
      {@render operationList(key, sections[key], sectionCount(sections, key, today).hidden > 0, id)}
    {/if}
  </section>
{/snippet}

<section class="flex flex-col gap-5" data-workspace={workspace.id}>
  <h1 class="min-w-0 text-3xl">{m.home_greeting({ name: user.name })}</h1>

  {#if accounts.length > 0}
    <DashboardBalance workspaceId={workspace.id} {accounts} {today} refreshKey={summaryTick} />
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
            <div class="acct-pairs">
              <p class="acct-proj acct-pair" data-cleared><span>{m.account_cleared_balance()}</span> <Amount value={a.clearedBalance} currency={a.currency} size="small" kind="balance" /></p>
              {#if a.projectedBalance !== null}
                <p class="acct-proj acct-pair"><span>{m.home_projected_eom()}</span> <Amount value={a.projectedBalance} currency={a.currency} size="small" kind="balance" approximate={projectedIsApproximate(a)} /></p>
              {/if}
            </div>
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

  <BudgetsDashboard workspaceId={workspace.id} {today} reload={summaryTick} accounts={loaded === null || loaded === "error" ? loaded : loaded.accounts}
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
    <SummaryTable workspaceId={workspace.id} nav={summaryNav} accounts={loaded && loaded !== "error" ? loaded.accounts : null} onnav={goSummary} {today} refreshKey={summaryTick} />
  {/if}

  <p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</section>

{#if dialog && loaded && loaded !== "error"}
  {#key dialog}
    <OperationDialog workspaceId={workspace.id} accounts={loaded.accounts} operation={dialog.operation} transfer={dialog.transfer} accountId={dialog.operation?.accountId ?? ""} {today}
      bind:categories bind:payees recentPayees={recentPayeeIds(sections && sections !== "error" ? [...sections.recent.rows, ...sections.todo.rows] : [], payees ?? [])} onsaved={(...saved) => (savedDates.set(saved[0].id, saved[0].date), flow.saved(...saved))} ondelete={flow.remove} ontransfersaved={(...saved) => (savedDates.set(saved[0].sourceOperationId, saved[0].date), flow.transferSaved(...saved))} ontransferdeleted={flow.transferDeleted} onclose={closeDialog} />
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
