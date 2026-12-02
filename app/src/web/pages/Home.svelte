<script lang="ts">
  import { onDestroy } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchAccountList, fetchOperations, setCleared, type CurrentUser, type WorkspaceSummary } from "../lib/api";
  import { sortAccounts, type Account, type AccountWithBalances, type CurrencyTotal } from "../lib/accounts";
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
  import { accountPath } from "../lib/routes";
  import { localToday } from "../lib/today";
  import { swatchColor } from "../lib/workspace-menu";
  import { latestOnly } from "../lib/latest";
  import { currentLocale } from "../lib/current-locale.svelte";
  import Amount from "../components/Amount.svelte";
  import PointingBox from "../components/PointingBox.svelte";
  import Toast from "../components/Toast.svelte";

  /**
   * `oncreate` opens the account creation dialog and `onedit` the edition of an account: both are
   * given by the page that hosts the dialog, and do nothing until it exists.
   */
  let { user, workspace, reload = 0, oncreate = () => {}, onedit = () => {} }: {
    user: CurrentUser;
    workspace: WorkspaceSummary;
    /** Changes whenever the accounts were modified elsewhere: the lists are fetched again, without the loading state. */
    reload?: number;
    oncreate?: () => void;
    onedit?: (account: Account) => void;
  } = $props();

  /** How long a pointed row stays in its section, with its annotation, before it moves. */
  const HOLD_MS = 1200;
  const FLASH_MS = 1600;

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
  let toast = $state<{ message: string; action?: { label: string; run: () => void } } | null>(null);

  let shownWorkspace: string | null = null;
  const nextAccounts = latestOnly();
  const nextSections = latestOnly();
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  function loadAccounts(id: string, day: string) {
    // Answers can come back in any order, or fail: only the latest request counts.
    const isLatest = nextAccounts();
    return fetchAccountList(id, day, endOfMonth(day))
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

  const destinationOf = (op: HomeOperation): "recent" | "todo" | "out" =>
    inRecent(op, today) ? "recent" : inTodo(op, today) ? "todo" : "out";

  async function toggle(row: HomeOperation, next: boolean) {
    if (pending[row.id]) return;
    const id = workspace.id;
    pending = { ...pending, [row.id]: true };
    announcement = m.home_clearing();
    const saved = await setCleared(id, row.id, next);
    const { [row.id]: _done, ...rest } = pending;
    pending = rest;
    if (workspace.id !== id) return;
    if (!saved) {
      // The row stays as it was.
      announcement = "";
      toast = { message: m.home_clear_error() };
      return;
    }
    // Pointing another row ends the wait of the previous one at once.
    flushHold();
    const op: HomeOperation = { ...row, ...saved, cleared: saved.cleared };
    held = { op, destination: destinationOf(op) };
    announcement = (saved.cleared ? m.home_cleared_done : m.home_cleared_undone)({ description: row.description });
    loadAccounts(id, today);
    holdTimer = setTimeout(flushHold, HOLD_MS);
  }

  /** The "Cleared" toast's action: puts the operation back among the ones to clear. */
  async function undo(op: HomeOperation) {
    const id = workspace.id;
    const saved = await setCleared(id, op.id, false);
    if (workspace.id !== id) return;
    if (!saved) {
      toast = { message: m.home_clear_error() };
      return;
    }
    announcement = m.home_cleared_undone({ description: op.description });
    loadAccounts(id, today);
    loadSections(id, today);
  }

  const noteOf = (destination: "recent" | "todo" | "out") =>
    destination === "recent" ? m.home_moves_recent() : destination === "todo" ? m.home_moves_back() : m.home_moves_out();

  const relativeLabel = (day: string) => {
    const rel = relativeDay(day, today);
    return rel === "today" ? m.home_day_today() : rel === "yesterday" ? m.home_day_yesterday() : rel === "tomorrow" ? m.home_day_tomorrow() : rel === "upcoming" ? m.home_day_upcoming() : null;
  };
</script>

<svelte:window onfocus={refreshOnFocus} />

{#snippet operationList(section: Section, titleId: string)}
  <div role="table" class="op-table" aria-labelledby={titleId}>
    {#each groupByDay(section.rows) as group (group.date)}
      {@const late = group.rows.some((r) => lateDays(r, today) > 0)}
      {@const rel = relativeLabel(group.date)}
      <div role="rowgroup">
        <div role="row" class="op-day" data-late={late}>
          <span role="rowheader"><span class="op-day-date">{dayLong(group.date, locale)}</span>{#if rel}<span class="op-tag">{rel}</span>{/if}</span>
          {#if group.total !== null}
            <span role="cell"><Amount value={group.total} currency={group.rows[0].currency} size="small" /></span>
          {/if}
        </div>
        {#each group.rows as row (row.id)}
          {@const isHeld = held?.op.id === row.id}
          {@const checked = isHeld ? held!.op.cleared : row.cleared}
          {@const days = lateDays(row, today)}
          <div role="row" class="op-row" data-op={row.id} data-held={isHeld} data-flash={flashId === row.id}>
            <div role="cell">
              <PointingBox
                {checked}
                busy={!!pending[row.id]}
                label={m.home_operation_cleared_label({ description: row.description, date: dayShort(row.date, locale) })}
                onchange={(next) => toggle(row, next)}
              />
            </div>
            <div role="cell" class="op-desc">
              <span class="op-text" title={row.description}>{row.description}</span>
              {#if days > 0}
                <span class="op-tag op-tag-late">{m.home_late_tag({ days })}</span><span class="sr-only">{m.home_late_sr()}</span>
              {/if}
              <a class="op-acct" href={accountPath(workspace.id, row.accountId)}>
                <span class="dot" style:background-color={swatchColor(row.accountColor)} aria-hidden="true"></span>{row.accountName}
              </a>
              {#if isHeld}<span class="op-note" role="status">{noteOf(held!.destination)}</span>{/if}
            </div>
            <div role="cell" class="op-amt"><Amount value={row.amount} currency={row.currency} size="small" /></div>
          </div>
        {/each}
      </div>
    {/each}
  </div>
{/snippet}

{#snippet listSection(key: "todo" | "recent", title: string, help: string, empty: string)}
  {@const id = `home-${key}-title`}
  <section aria-labelledby={id} data-section={key}>
    <div class="home-sechead">
      <h2 {id} class="label">{title}</h2>
      {#if sections && sections !== "error"}
        {@const s = sections[key]}
        <span class="home-count" data-count>{s.total > SECTION_LIMIT && s.total > s.rows.length ? m.home_count_of({ shown: s.rows.length, total: s.total }) : s.total}</span>
      {/if}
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
      <div role="table" class="acct-table" aria-label={m.home_accounts_table()}>
        <div role="row" class="acct-head">
          <span role="columnheader">{m.home_account_col()}</span>
          <span role="columnheader">{m.home_balance_col()}</span>
          <span role="columnheader">{m.home_projected_col()}</span>
          <span role="presentation"></span>
        </div>
        {#each accounts as a (a.id)}
          <div role="row" class="acct-row" data-account={a.name}>
            <div role="cell" class="acct-name">
              <span class="dot" style:background-color={swatchColor(a.color)} aria-hidden="true"></span>
              <a class="acct-link" href={accountPath(workspace.id, a.id)}>{a.name}</a>
              <span class="acct-cur">{a.currency}</span>
            </div>
            <div role="cell" class="acct-num"><span class="acct-lab" aria-hidden="true">{m.home_balance_col()}</span><Amount value={a.balance} currency={a.currency} size="small" /></div>
            <div role="cell" class="acct-num">
              <span class="acct-lab" aria-hidden="true">{m.home_projected_short()}</span>
              {#if a.projectedBalance !== null}<Amount value={a.projectedBalance} currency={a.currency} size="small" />{/if}
            </div>
            <div role="cell" class="acct-edit-cell">
              <button type="button" class="acct-edit" aria-label={m.account_edit_aria({ name: a.name })} onclick={() => onedit(a)}>{m.home_edit()}</button>
            </div>
          </div>
        {/each}
      </div>
      <button type="button" class="btn btn-secondary mt-4" onclick={oncreate}>{m.account_add()}</button>
      <div class="mt-6 flex flex-col gap-2" data-totals>
        <h3 class="label">{m.accounts_totals()}</h3>
        <div class="acct-table">
          {#each totals as t (t.currency)}
            <div class="acct-total" role="group" aria-label={t.currency}>
              <span class="acct-cur">{t.currency}</span>
              <span class="acct-num"><span class="acct-lab" aria-hidden="true">{m.home_balance_col()}</span><Amount value={t.balance} currency={t.currency} size="small" /></span>
              <span class="acct-num">
                <span class="acct-lab" aria-hidden="true">{m.home_projected_short()}</span>
                {#if t.projectedBalance !== undefined}<Amount value={t.projectedBalance} currency={t.currency} size="small" />{/if}
              </span>
              <span></span>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </section>

  {@render listSection("todo", m.home_todo_title(), m.home_todo_help(), m.home_todo_empty())}
  {@render listSection("recent", m.home_recent_title(), m.home_recent_help(), m.home_recent_empty())}

  <p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</section>

{#if toast}
  {#key toast}
    <Toast message={toast.message} action={toast.action} duration={toast.action ? 8000 : 3500} onclose={() => (toast = null)} />
  {/key}
{/if}
