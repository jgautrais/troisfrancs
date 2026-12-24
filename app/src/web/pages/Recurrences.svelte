<script lang="ts">
  import { onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchAccountList, type WorkspaceSummary } from "../lib/api";
  import type { AccountWithBalances } from "../lib/accounts";
  import type { CategoryNode } from "../lib/category-manage";
  import type { Payee } from "../lib/payees-api";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { formatDayLongYear } from "../lib/day-format";
  import { deleteSchedule, fetchScheduleItems, stopSchedule } from "../lib/operations-api";
  import {
    confirmCounts,
    isEnded,
    pageErrorKey,
    scheduleEnd,
    scheduleFrequency,
    scheduleLabel,
    scheduleSubline,
    sortSchedules,
    type ScheduleItem,
  } from "../lib/recurrence-page";
  import { plainToast, type ToastData } from "../lib/toast";
  import { onDataChanged, wrote } from "../lib/app-events";
  import { latestOnly } from "../lib/latest";
  import { localToday } from "../lib/today";
  import { swatchColor } from "../lib/workspace-menu";
  import { ruleTexts } from "../components/rule-texts";
  import Amount from "../components/Amount.svelte";
  import OperationDialog from "../components/OperationDialog.svelte";
  import Toast from "../components/Toast.svelte";
  import EmptyMark from "../components/EmptyMark.svelte";

  /** `oncount` tells the navigation how many recurrences there are, so it never counts them again. */
  let { workspace, oncount }: { workspace: WorkspaceSummary; oncount: (count: number) => void } = $props();

  const id = $derived(workspace.id);
  const locale = $derived(currentLocale.value);
  const texts = $derived(ruleTexts(locale));
  const text = (key: string) => (m as unknown as Record<string, () => string>)[key]();

  let items = $state<ScheduleItem[] | null>(null);
  let accounts = $state<AccountWithBalances[]>([]);
  let failed = $state(false);
  let toast = $state<ToastData | null>(null);
  /** The dialog: a new recurrence, or the rule editor of one Schedule; `opener` takes the focus back. */
  let dialog = $state<{ rule?: string; opener: HTMLElement | null } | null>(null);
  let categories = $state<CategoryNode[] | null>(null);
  let payees = $state<Payee[] | null>(null);
  /** The inline confirmation: one at a time, under the row of its rule. */
  let confirming = $state<{ id: string; kind: "stop" | "delete"; opener: HTMLElement | null } | null>(null);
  let busy = $state(false);
  let confirmError = $state<string | null>(null);
  let today = $state(localToday());

  const sorted = $derived(sortSchedules(items ?? []));
  const accountOf = (accountId: string) => accounts.find((a) => a.id === accountId);
  const countText = (n: number) => (n === 1 ? m.recur_page_count_one() : m.recur_page_count_many({ count: n }));
  const nameOf = (s: ScheduleItem) => scheduleLabel(s, s.targetAccountId ? m.xfer_row_label() : "");

  const nextLoad = latestOnly();
  /** `quiet`: a read again of a list on screen, which stays as it is if the request fails. */
  async function load(quiet = false) {
    failed = false;
    today = localToday();
    const isLatest = nextLoad();
    const [list, accountList] = await Promise.all([fetchScheduleItems(id, today).catch(() => null), fetchAccountList(id).catch(() => null)]);
    if (!isLatest()) return;
    if (!list || !accountList) {
      if (!quiet) failed = true;
      return;
    }
    accounts = accountList.accounts;
    items = list;
    oncount(list.length);
  }

  onMount(() => {
    void load();
    return onDataChanged(() => {
      // The dialog of this page reads them again: a category or a payee may be new.
      categories = null;
      payees = null;
      void load(items !== null);
    });
  });

  const say = (message: string) => (toast = plainToast(message));

  async function focusMain() {
    await tick();
    document.querySelector<HTMLElement>("main")?.focus();
  }

  function openConfirm(s: ScheduleItem, kind: "stop" | "delete", opener: HTMLElement) {
    confirmError = null;
    confirming = { id: s.id, kind, opener };
    void tick().then(() => document.querySelector<HTMLElement>("[data-confirm-action]")?.focus());
  }

  function cancelConfirm() {
    const opener = confirming?.opener;
    confirming = null;
    confirmError = null;
    if (opener && document.contains(opener)) opener.focus();
  }

  async function confirm(s: ScheduleItem) {
    if (!confirming || busy) return;
    const kind = confirming.kind;
    busy = true;
    confirmError = null;
    let out: Awaited<ReturnType<typeof stopSchedule>>;
    try {
      out = kind === "stop" ? await stopSchedule(id, s.id, localToday()) : await deleteSchedule(id, s.id, localToday());
    } catch {
      out = { code: "network" };
    } finally {
      busy = false;
    }
    if ("code" in out) {
      // A rule that is gone or already ended: the list is out of date, show it as it is now.
      if (out.code === "schedule_not_found" || out.code === "no_upcoming_occurrence") {
        confirming = null;
        await load();
        say(text(pageErrorKey(out.code)));
        return;
      }
      confirmError = pageErrorKey(out.code);
      return;
    }
    confirming = null;
    wrote();
    const n = out.deleted;
    say(kind === "stop" ? (n === 1 ? m.recur_toast_stopped_one() : m.recur_toast_stopped_many({ count: n })) : n === 1 ? m.recur_toast_removed_one() : m.recur_toast_removed_many({ count: n }));
    await load();
    await focusMain();
  }

  function closeDialog() {
    const opener = dialog?.opener;
    dialog = null;
    if (opener && document.contains(opener)) opener.focus();
  }

  /** `message` replaces the count: the recurrence was created, but not what goes with it. */
  const created = (_operation: unknown, _created: boolean, occurrenceCount?: number, message?: string) => {
    say(message ?? (occurrenceCount === 1 ? m.recur_toast_created_one() : m.recur_toast_created_many({ count: occurrenceCount ?? 0 })));
    wrote();
    void load();
  };
  const ruleSaved = (message: string) => {
    say(message);
    wrote();
    void load();
  };
</script>

<section class="page panel" data-page="recurrences" aria-busy={!items && !failed}>
  <header class="head">
    <h1 class="title">{m.recur_page_title()}</h1>
    {#if items && items.length > 0 && accounts.length > 0}
      <button type="button" class="btn btn-primary" data-testid="add-recurrence" onclick={(e) => (dialog = { opener: e.currentTarget })}>{m.recur_page_add()}</button>
    {/if}
  </header>

  {#if failed}
    <div class="state">
      <p class="alert alert-danger" role="alert">{m.recur_page_load_error()}</p>
      <button type="button" class="btn btn-secondary mt-3" onclick={() => load()}>{m.recur_page_retry()}</button>
    </div>
  {:else if !items}
    <p class="state muted" role="status">{m.recur_page_loading()}</p>
  {:else if items.length === 0}
    <div class="empty" data-testid="recurrences-empty">
      <EmptyMark name="recurrences" />
      <h2 class="empty-title">{m.recur_page_empty_title()}</h2>
      <p class="muted">{m.recur_page_empty_text()}</p>
      {#if accounts.length > 0}
        <button type="button" class="btn btn-primary" data-testid="add-recurrence" onclick={(e) => (dialog = { opener: e.currentTarget })}>{m.recur_page_add()}</button>
      {/if}
    </div>
  {:else}
    <p class="help">{m.recur_page_help()} <span class="total">{countText(items.length)}</span></p>
    <div class="table-wrap">
    <table class="rules">
      <caption class="sr-only">{countText(items.length)}</caption>
      <thead>
        <tr>
          <th scope="col" class="c-date">{m.recur_col_next()}</th>
          <th scope="col" class="c-label">{m.recur_col_label()}</th>
          <th scope="col" class="c-account">{m.recur_col_accounts()}</th>
          <th scope="col" class="c-frequency">{m.recur_col_frequency()}</th>
          <th scope="col" class="c-end">{m.recur_col_end()}</th>
          <th scope="col" class="num c-amount">{m.recur_col_amount()}</th>
          <th scope="col" class="c-actions"><span class="sr-only">{m.recur_col_actions()}</span></th>
        </tr>
      </thead>
      <tbody>
        {#each sorted as s (s.id)}
          {@const account = accountOf(s.accountId)}
          {@const ended = isEnded(s)}
          {@const open = confirming?.id === s.id ? confirming : null}
          {@const counts = confirmCounts(s)}
          {@const target = s.targetAccountId ? accountOf(s.targetAccountId) : undefined}
          {@const sub = scheduleSubline(s, m.xfer_row_label())}
          <tr class="rule" class:ended class:confirming={open} data-rule={s.id} data-ended={ended ? "" : undefined}>
            <td class="c-date">
              <span class="sr-only">{m.recur_col_next()} : </span>
              {#if s.nextDate}{formatDayLongYear(s.nextDate, locale)}{:else}<span class="tag">{m.recur_page_ended_tag()}</span>{/if}
            </td>
            <td class="c-label">
              <span class="label-line"><span class="label-text" title={nameOf(s)}>{nameOf(s)}</span><svg class="recur-icon" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" aria-hidden="true"><path d="M11.5 7a4.5 4.5 0 1 1-1.4-3.25" /><path d="M10.6 1v3h-3" /></svg><span class="sr-only">{m.recur_row_sr()}</span></span>
              {#if sub}<span class="sub" title={sub}>{sub}</span>{/if}
            </td>
            <td class="c-account">
              {#if account && target}
                <span class="account pair" title={m.xfer_row_merged({ from: account.name, to: target.name })}>
                  <span class="account-end"><span class="dot" style:background-color={swatchColor(account.color)} aria-hidden="true"></span><span class="account-name" aria-hidden="true">{account.name}</span></span>
                  <span class="account-end"><span class="dot" style:background-color={swatchColor(target.color)} aria-hidden="true"></span><span class="account-name" aria-hidden="true">→ {target.name}</span></span>
                  <span class="sr-only">{m.xfer_row_merged_sr({ from: account.name, to: target.name })}</span>
                </span>
              {:else if account}<span class="account" title={account.name}><span class="dot" style:background-color={swatchColor(account.color)} aria-hidden="true"></span><span class="account-name">{account.name}</span></span>{/if}
            </td>
            <td class="c-frequency"><span class="mlabel" aria-hidden="true">{m.recur_page_frequency_line({ value: "" })}</span><span class="sr-only mlabel-sr">{m.recur_col_frequency()} : </span>{scheduleFrequency(s, texts)}</td>
            <td class="c-end"><span class="mlabel" aria-hidden="true">{m.recur_page_end_line({ value: "" })}</span><span class="sr-only mlabel-sr">{m.recur_col_end()} : </span>{scheduleEnd(s, texts)}</td>
            <td class="c-amount num"><span class="sr-only">{m.recur_col_amount()} : </span><Amount value={s.amount} currency={account?.currency ?? "EUR"} size="small" estimated={s.estimated} neutral={!!s.targetAccountId} /></td>
            <td class="c-actions">
              <span class="actions">
                {#if !ended}
                  <button type="button" class="btn btn-secondary act" data-act="edit" aria-label={m.recur_act_edit_label({ name: nameOf(s) })} onclick={(e) => (dialog = { rule: s.id, opener: e.currentTarget })}>{m.recur_act_edit()}</button>
                  <button type="button" class="btn btn-secondary act" data-act="stop" aria-label={m.recur_act_stop_label({ name: nameOf(s) })} onclick={(e) => openConfirm(s, "stop", e.currentTarget)}>{m.recur_act_stop()}</button>
                {/if}
                <button type="button" class="btn btn-danger act" data-act="delete" aria-label={m.recur_act_delete_label({ name: nameOf(s) })} onclick={(e) => openConfirm(s, "delete", e.currentTarget)}>{m.recur_act_delete()}</button>
              </span>
            </td>
          </tr>
          {#if open}
            <tr class="confirm-row" data-confirm-for={s.id}>
              <td colspan="7">
                <div class="confirm" role="alertdialog" aria-labelledby="confirm-title-{s.id}" aria-describedby="confirm-text-{s.id}">
                  <p class="confirm-line">
                    <strong id="confirm-title-{s.id}">{open.kind === "stop" ? m.recur_stop_title() : m.recur_delete_title()}</strong>
                    <span aria-hidden="true"> · </span>
                    <span id="confirm-text-{s.id}">
                      {#if open.kind === "stop"}
                        {counts.upcoming === 1 ? m.recur_stop_upcoming_one() : m.recur_stop_upcoming_many({ count: counts.upcoming })}{counts.settled > 0 ? m.recur_stop_kept() : ""}
                      {:else}
                        {counts.upcoming === 0 ? m.recur_delete_upcoming_none() : counts.upcoming === 1 ? m.recur_delete_upcoming_one() : m.recur_delete_upcoming_many({ count: counts.upcoming })}{counts.settled === 0 ? "" : counts.settled === 1 ? m.recur_delete_kept_one() : m.recur_delete_kept_many({ count: counts.settled })}
                      {/if}
                    </span>
                  </p>
                  {#if confirmError}<p class="confirm-error" role="alert">{text(confirmError)}</p>{/if}
                  <div class="confirm-buttons">
                    <button type="button" class="btn btn-secondary act" onclick={cancelConfirm}>{m.account_cancel()}</button>
                    <button type="button" class="btn btn-danger-solid act" data-confirm-action disabled={busy} onclick={() => confirm(s)}>{open.kind === "stop" ? m.recur_stop_confirm() : m.recur_delete_confirm()}</button>
                  </div>
                </div>
              </td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
    </div>
  {/if}
</section>

{#if dialog && accounts.length > 0}
  {#key dialog}
    <OperationDialog workspaceId={id} {accounts} accountId={accounts[0].id} {today} editRule={dialog.rule} startRepeat={dialog.rule === undefined}
      bind:categories bind:payees onsaved={created} onrulesaved={ruleSaved} onclose={closeDialog} />
  {/key}
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} action={toast.action} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}

<style>
  .page { min-width: 0; }
  .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-2); }
  .title { margin: 0; font-size: var(--text-2xl); }
  .help { margin: 0 0 var(--space-4); font-size: var(--text-sm); color: var(--ink-muted); }
  .total { font-family: var(--font-mono); font-size: var(--text-xs); white-space: nowrap; }
  .state { padding: var(--space-4) 0; }
  .muted { color: var(--ink-muted); }
  .empty { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; color: var(--ink-faint); }
  .empty-title { margin: 0; font-size: var(--text-lg); font-weight: var(--weight-medium); color: var(--ink); }
  .empty .muted { margin: 0 0 var(--space-3); max-width: 32rem; font-size: var(--text-sm); }

  .table-wrap { overflow-x: auto; }
  /* Fixed widths at 1280 px (paper 1142 px of content): one line per rule, the label takes what is left (about 12rem). */
  .rules { width: 100%; min-width: 58rem; table-layout: fixed; border-collapse: collapse; border-top: 1px solid var(--line-strong); font-size: var(--text-sm); }
  th { padding: var(--space-2); font-family: var(--font-mono); font-size: var(--text-xs); font-weight: var(--weight-medium); letter-spacing: var(--tracking-label); text-align: left; text-transform: uppercase; color: var(--ink-muted); background: var(--bg-sunken); }
  td { padding: var(--space-2); vertical-align: top; border-bottom: 1px solid var(--line); }
  td.c-amount { padding-right: var(--space-4); }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .rule.confirming td { background: var(--bg-band); }
  .rule.ended td { color: var(--ink-muted); }
  .confirm-row td { padding: var(--space-2); background: var(--bg-band); }
  th.c-date { width: 9.5rem; }
  th.c-account { width: 10rem; }
  th.c-frequency { width: 9.5rem; }
  th.c-end { width: 6rem; }
  th.c-amount { width: 8rem; }
  th.c-actions { width: 15rem; }
  .c-date, .c-amount { white-space: nowrap; }
  .tag { display: inline-block; padding: 0 var(--space-2); font-size: var(--text-xs); color: var(--ink-muted); border: 1px solid var(--line-strong); border-radius: var(--radius); }
  .c-label { max-width: 18rem; overflow: hidden; }
  .label-line { display: flex; align-items: baseline; min-width: 0; gap: 0; }
  .label-line .recur-icon { flex: none; }
  .label-text { min-width: 0; overflow: hidden; font-weight: var(--weight-semibold); color: var(--ink); text-overflow: ellipsis; white-space: nowrap; }
  .rule.ended .label-text { color: var(--ink-muted); }
  .sub { display: block; overflow: hidden; font-size: var(--text-xs); color: var(--ink-muted); text-overflow: ellipsis; white-space: nowrap; }
  .c-account { max-width: 12rem; }
  .account { display: flex; align-items: center; min-width: 0; gap: var(--space-2); }
  /* A transfer: source above, target below, each name cut on its own. */
  .account.pair { flex-direction: column; align-items: stretch; gap: 0; }
  .account-end { display: flex; align-items: center; min-width: 0; gap: var(--space-2); }
  .account-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .c-frequency, .c-end { color: var(--ink); }
  .rule.ended .c-frequency, .rule.ended .c-end { color: var(--ink-muted); }
  .rule.ended .c-amount :global(.amount) { color: var(--ink-muted); }
  .mlabel { display: none; }
  .actions { display: flex; flex-wrap: nowrap; justify-content: flex-end; gap: var(--space-2); }
  .act { min-height: 2rem; padding: 0 var(--space-2); font-size: var(--text-sm); }
  .confirm { padding: var(--space-3); background: var(--bg-card); border: 1px solid var(--alert-danger); border-radius: var(--radius-card); }
  .confirm-line { margin: 0 0 var(--space-3); overflow-wrap: anywhere; }
  .confirm-error { margin: 0 0 var(--space-3); color: var(--alert-danger); }
  .confirm-buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--space-2); }

  @media (max-width: 47.5rem) {
    .table-wrap { overflow: visible; }
    .rules { min-width: 0; }
    .rules, tbody { display: block; }
    thead { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .rule { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
    .rule td { padding: 0; border: 0; }
    .rule.confirming td { background: transparent; }
    .rule.confirming { background: var(--bg-band); }
    .c-date { grid-column: 1; grid-row: 1; font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-muted); white-space: normal; }
    .c-label { grid-column: 1; grid-row: 2; max-width: none; min-width: 0; }
    .label-line { align-items: flex-start; }
    .label-line .recur-icon { margin-top: 0.3rem; }
    .label-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; white-space: normal; overflow-wrap: anywhere; }
    .sub { white-space: normal; overflow-wrap: anywhere; }
    .c-amount { grid-column: 2; grid-row: 1 / span 2; align-self: start; }
    .c-account, .c-frequency, .c-end, .c-actions { grid-column: 1 / -1; max-width: none; min-width: 0; margin-top: var(--space-1); }
    .c-account { overflow-wrap: anywhere; }
    .c-frequency, .c-end { font-size: var(--text-xs); color: var(--ink-muted); overflow-wrap: anywhere; }
    .mlabel { display: inline; }
    .mlabel-sr { display: none !important; }
    .actions { flex-wrap: wrap; justify-content: flex-start; gap: var(--space-2); margin-top: var(--space-2); }
    .act { min-height: 2.75rem; padding: 0 var(--space-3); }
    .confirm-row { display: block; padding: var(--space-2) 0; border-bottom: 1px solid var(--line); background: var(--bg-band); }
    .confirm-row td { display: block; padding: 0 var(--space-2); background: transparent; border: 0; }
    .confirm-buttons { justify-content: flex-start; }
  }
</style>
