<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { revisionAt } from "../../shared/budget-remainder";
  import { formatAmount } from "../../shared/money";
  import type { AccountWithBalances } from "../lib/accounts";
  import { createBudget, fetchBudgetTracking, reviseBudget } from "../lib/budgets-api";
  import { budgetErrorKey, formatMonth, monthOf, targetOf, targetText, type Budget } from "../lib/budgets-page";
  import {
    createBody,
    defaultAccount,
    fieldsOf,
    monthChoices,
    reviseBody,
    validateBudgetForm,
    type BudgetField,
    type BudgetFields,
  } from "../lib/budget-form";
  import type { CategoryNode } from "../lib/category-manage";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { swatchColor } from "../lib/workspace-menu";
  import AmountInput from "./AmountInput.svelte";

  /**
   * Creates (`budget` absent) or edits a Budget, in the bottom sheet of the operation dialog (DESIGN.md, "Create and edit dialog").
   * Editing writes a revision at the month of effect (the current month or a future one, never a past one); category, currency and
   * periodicity are shown and cannot change. `onsaved` runs after the write, `onremove` when the person asks to delete.
   */
  let { workspaceId, budget, categories, accounts, today, onsaved, onremove, onclose }: {
    workspaceId: string;
    budget?: Budget;
    categories: readonly CategoryNode[];
    accounts: readonly AccountWithBalances[];
    /** The browser's day, "YYYY-MM-DD". */
    today: string;
    onsaved: (budget: Budget, created: boolean) => void;
    onremove?: (budget: Budget) => void;
    onclose: () => void;
  } = $props();

  const uid = $props.id();
  const id = (name: string) => `${uid}-${name}`;
  const text = (key: string, params?: Record<string, string | number>) => (m as unknown as Record<string, (p?: Record<string, string | number>) => string>)[key](params);
  const locale = $derived(currentLocale.value);

  const initial = untrack(() => budget);
  const now = untrack(() => monthOf(today));
  const currencies = untrack(() => [...new Set(accounts.map((a) => a.currency))]);
  const firstMonth = initial && initial.startMonth > now ? initial.startMonth : now;
  const start: BudgetFields = initial
    ? fieldsOf(initial, firstMonth)
    : { target: "", currency: currencies[0] ?? "EUR", period: "month", amount: null, projected: false, accountId: null, month: now, active: true };
  let f = $state<BudgetFields>({ ...start, accountId: start.accountId ?? defaultAccount(untrack(() => accounts), start.currency) });

  let dialog: HTMLDialogElement;
  let busy = $state(false);
  let errors = $state<{ field: BudgetField; key: string }[]>([]);
  let formError = $state<string | null>(null);
  let reminder = $state<{ amount: number; consumed: number | null; remainder: number | null } | null>(null);

  const editing = initial !== undefined;
  const target = $derived(initial ? targetOf(initial, categories) : null);
  const chosen = $derived.by(() => {
    if (f.target === "") return null;
    const sub = f.target.startsWith("s:");
    const key = f.target.slice(2);
    const category = categories.find((c) => (sub ? c.subcategories.some((s) => s.id === key) : c.id === key));
    return category ? { swatch: category.swatch } : null;
  });
  const currencyAccounts = $derived(accounts.filter((a) => a.currency === f.currency));
  const months = $derived(monthChoices(today, initial?.startMonth));
  const errorOf = (field: BudgetField) => errors.find((e) => e.field === field);
  const unit = $derived(`${f.currency}${f.period === "year" ? m.budget_per_year() : m.budget_per_month()}`);
  const money = (minor: number) => formatAmount(minor, locale, initial?.currency ?? f.currency);

  onMount(() => {
    dialog.showModal();
    if (!initial) return;
    // The reminder: what is in force now, what has been spent this month and what is left (the API's own figures).
    const year = Number(now.slice(0, 4));
    fetchBudgetTracking(workspaceId, initial.id, year, today)
      .then((out) => {
        const line = out?.budgets[0]?.months.find((x) => x.month === now);
        const revision = revisionAt(initial.revisions, now) ?? initial.revisions[0]!;
        reminder = {
          amount: revision.amount,
          // The consumed amount of the whole period (the calendar year for a yearly Budget), so that amount minus consumed is the remainder.
          consumed: line?.periodConsumed ?? null,
          remainder: line?.periodRemainder ?? null,
        };
      })
      .catch(() => {
        const revision = revisionAt(initial.revisions, now) ?? initial.revisions[0]!;
        reminder = { amount: revision.amount, consumed: null, remainder: null };
      });
  });

  function chooseCurrency(code: string) {
    f.currency = code;
    f.accountId = defaultAccount(accounts, code);
  }

  async function focusFirstError(list: typeof errors) {
    await tick();
    const first = list[0];
    if (!first) return;
    document.getElementById(first.field === "amount" ? "budget-amount" : id(first.field))?.focus();
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    formError = null;
    errors = validateBudgetForm(f, editing, currencyAccounts.length);
    if (errors.length) return void (await focusFirstError(errors));
    busy = true;
    let out: Awaited<ReturnType<typeof createBudget>>;
    try {
      out = initial ? await reviseBudget(workspaceId, initial.id, reviseBody(f, today)) : await createBudget(workspaceId, createBody(f, today));
    } catch {
      out = { code: "network" };
    } finally {
      busy = false;
    }
    if ("code" in out) {
      const { key, field } = budgetErrorKey(out.code);
      // Currency and periodicity are chosen from fixed lists: a refusal there is shown as a form error.
      if (field && field !== "currency" && field !== "period") {
        errors = [{ field, key }];
        return void (await focusFirstError(errors));
      }
      formError = key;
      await tick();
      document.getElementById(id("summary"))?.focus();
      return;
    }
    onsaved(out.value, !initial);
    dialog.close();
  }

  function remove() {
    if (!initial) return;
    onremove?.(initial);
    dialog.close();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      (event.currentTarget as HTMLElement).querySelector("form")?.requestSubmit();
    }
  }

  /** A click on the backdrop lands on the dialog element itself, not on its content. */
  function onbackdrop(event: MouseEvent) {
    if (event.target === dialog) dialog.close();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="sheet" aria-labelledby={id("title")} {onclose} {onkeydown} onclick={onbackdrop}>
  <form class="sheet-form" onsubmit={save} novalidate>
    <header class="sheet-head">
      <h2 id={id("title")} class="m-0 text-xl">{initial && target ? m.budget_dialog_edit_title({ name: targetText(target) }) : m.budget_dialog_new_title()}</h2>
      <button type="button" class="sheet-close" aria-label={m.operation_close()} onclick={() => dialog.close()}>×</button>
    </header>

    <div class="sheet-body bd-body">
      {#if formError}
        <p id={id("summary")} class="sheet-wide alert alert-danger" role="alert" tabindex="-1">{text(formError)}</p>
      {/if}

      {#if initial && reminder}
        <dl class="sheet-wide reminder" aria-label={m.budget_reminder_label()}>
          <div><dt class="label">{m.budget_reminder_amount()}</dt><dd>{money(reminder.amount)}{initial.period === "year" ? m.budget_per_year() : m.budget_per_month()}</dd></div>
          <div><dt class="label">{initial.period === "year" ? m.budget_reminder_spent_year() : m.budget_reminder_spent({ month: formatMonth(now, locale, "long") })}</dt><dd>{reminder.consumed === null ? "–" : money(reminder.consumed)}</dd></div>
          <div><dt class="label">{m.budget_reminder_remaining()}</dt><dd>{reminder.remainder === null ? "–" : money(reminder.remainder)}</dd></div>
        </dl>
      {/if}

      <div class="sheet-wide field">
        <label class="label" for={id("category")}>{m.budget_field_category()}</label>
        {#if initial && target}
          <p id={id("category")} class="ro" tabindex="-1"><span class="dot" style:background-color={swatchColor(target.swatch)} aria-hidden="true"></span><span class="ro-text">{targetText(target)}</span></p>
          <p class="hint">{m.budget_locked_hint()}</p>
        {:else}
          <div class="catpick">
            {#if chosen}<span class="dot" style:background-color={swatchColor(chosen.swatch)} aria-hidden="true"></span>{/if}
            <select id={id("category")} class="input" bind:value={f.target} aria-invalid={errorOf("category") ? "true" : undefined} aria-describedby={errorOf("category") ? id("category-error") : undefined} data-invalid={errorOf("category") ? "true" : undefined}>
              <option value="">{m.budget_choose_category()}</option>
              {#each categories as c (c.id)}
                <option value="c:{c.id}">{c.name}</option>
                {#each c.subcategories as s (s.id)}<option value="s:{s.id}">↳ {s.name}</option>{/each}
              {/each}
            </select>
          </div>
        {/if}
        {#if errorOf("category")}<p id={id("category-error")} class="error" role="alert"><span aria-hidden="true">▲ </span>{text(errorOf("category")!.key, { currency: f.currency })}</p>{/if}
      </div>

      <div class="field">
        <label class="label" for={id("currency")}>{m.budget_field_currency()}</label>
        {#if initial}
          <p id={id("currency")} class="ro" tabindex="-1">{initial.currency}</p>
        {:else}
          <select id={id("currency")} class="input" value={f.currency} onchange={(e) => chooseCurrency(e.currentTarget.value)}>
            {#each currencies.length ? currencies : ["EUR"] as code (code)}<option value={code}>{code}</option>{/each}
          </select>
        {/if}
      </div>

      <div class="field">
        <label class="label" for={id("period")}>{m.budget_field_period()}</label>
        {#if initial}
          <p id={id("period")} class="ro" tabindex="-1">{initial.period === "year" ? m.budget_period_year() : m.budget_period_month()}</p>
        {:else}
          <select id={id("period")} class="input" bind:value={f.period}>
            <option value="month">{m.budget_period_month()}</option>
            <option value="year">{m.budget_period_year()}</option>
          </select>
        {/if}
      </div>

      <div class="sheet-wide">
        <AmountInput id="budget-amount" label={f.period === "year" ? m.budget_field_amount_year() : m.budget_field_amount_month()} bind:value={f.amount} currency={f.currency} unsigned {unit} showEmpty={errorOf("amount") !== undefined && f.amount === null} />
        {#if errorOf("amount") && f.amount !== null}<p class="error" role="alert"><span aria-hidden="true">▲ </span>{text(errorOf("amount")!.key)}</p>{/if}
      </div>

      <div class="sheet-wide repeat">
        <label class="repeat-switch">
          <input type="checkbox" role="switch" class="sr-only" bind:checked={f.projected} aria-describedby={id("projected-state")} />
          <span class="repeat-track" aria-hidden="true"><span class="repeat-thumb"></span></span>
          <span class="repeat-text">
            <span class="repeat-name">{m.budget_field_projected()}</span>
            <span id={id("projected-state")} class="repeat-state">{f.projected ? m.budget_projected_on() : m.budget_projected_off()}</span>
          </span>
        </label>
        {#if f.projected}
          <div class="field">
            <label class="label" for={id("account")}>{m.budget_field_account()}</label>
            <select id={id("account")} class="input" bind:value={f.accountId} aria-invalid={errorOf("account") ? "true" : undefined} aria-describedby={errorOf("account") ? id("account-error") : undefined} data-invalid={errorOf("account") ? "true" : undefined}>
              {#if currencyAccounts.length === 0}<option value="" disabled selected>{m.budget_no_account({ currency: f.currency })}</option>{/if}
              {#each currencyAccounts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
            </select>
            {#if errorOf("account")}<p id={id("account-error")} class="error" role="alert"><span aria-hidden="true">▲ </span>{text(errorOf("account")!.key)}</p>{/if}
          </div>
        {/if}
      </div>

      <div class="sheet-wide field">
        <label class="label" for={id("month")}>{initial ? m.budget_field_month_effect() : m.budget_field_month_first()}</label>
        <select id={id("month")} class="input" bind:value={f.month} aria-describedby={id("month-hint")}>
          {#each months as value (value)}<option {value}>{formatMonth(value, locale)}{value === now ? ` · ${m.budget_month_current()}` : ""}</option>{/each}
        </select>
        <p id={id("month-hint")} class="hint">{initial ? m.budget_month_effect_hint() : m.budget_month_first_hint()}</p>
        {#if errorOf("month")}<p class="error" role="alert"><span aria-hidden="true">▲ </span>{text(errorOf("month")!.key)}</p>{/if}
      </div>

      {#if initial}
        <div class="sheet-wide repeat">
          <label class="repeat-switch">
            <input type="checkbox" role="switch" class="sr-only" bind:checked={f.active} aria-describedby={id("active-state")} />
            <span class="repeat-track" aria-hidden="true"><span class="repeat-thumb"></span></span>
            <span class="repeat-text">
              <span class="repeat-name">{m.budget_field_active()}</span>
              <span id={id("active-state")} class="repeat-state">{f.active ? m.budget_active_on() : m.budget_active_off()}</span>
            </span>
          </label>
        </div>
      {/if}
    </div>

    <footer class="sheet-foot">
      {#if initial}
        <button type="button" class="btn btn-danger mr-auto" data-act="delete" onclick={remove}>{m.budget_delete()}</button>
      {/if}
      <button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>{m.account_cancel()}</button>
      <button type="submit" class="btn btn-primary" disabled={busy}>{m.account_save_submit()}</button>
    </footer>
  </form>
</dialog>

<style>
  .bd-body { align-content: start; }
  .field { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
  .catpick { display: flex; align-items: center; gap: var(--space-2); }
  .catpick select { flex: 1 1 auto; min-width: 0; }
  .ro { display: flex; align-items: center; gap: var(--space-2); min-height: 2.75rem; margin: 0; padding: var(--space-2) var(--space-3); color: var(--ink); background: var(--bg-sunken); border: 1px dashed var(--line-input); border-radius: var(--radius); }
  .ro-text { min-width: 0; overflow-wrap: anywhere; }
  .hint { margin: 0; font-size: var(--text-xs); color: var(--ink-muted); }
  .error { margin: 0; font-size: var(--text-sm); color: var(--alert-danger); }
  .reminder { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); margin: 0; padding: var(--space-3); background: var(--bg-band); border: 1px solid var(--line-strong); border-radius: var(--radius-card); }
  .reminder div { min-width: 0; }
  .reminder dt { margin: 0; overflow-wrap: anywhere; }
  .reminder dd { margin: var(--space-1) 0 0; font-variant-numeric: tabular-nums; font-weight: var(--weight-semibold); overflow-wrap: anywhere; }
  @media (max-width: 30rem) {
    .reminder { grid-template-columns: minmax(0, 1fr); }
  }
</style>
