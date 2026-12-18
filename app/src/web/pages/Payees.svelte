<script lang="ts">
  import { onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import type { WorkspaceSummary } from "../lib/api";
  import {
    PAYEES_MAX,
    RAIL_FROM,
    cleanPayeeName,
    groupByInitial,
    opsKey,
    payeeDeleted,
    payeeErrorKey,
    payeeSaved,
    searchPayees,
    validatePayeeName,
    type PayeeNode,
  } from "../lib/payee-manage";
  import * as api from "../lib/payees-api";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { plainToast, type ToastData } from "../lib/toast";
  import PayeeDeleteDialog from "../components/PayeeDeleteDialog.svelte";
  import PayeeSheet from "../components/PayeeSheet.svelte";
  import Toast from "../components/Toast.svelte";

  /** `oncount` tells the header menu how many payees there are, so it never counts them again. */
  let { workspace, oncount }: { workspace: WorkspaceSummary; oncount: (count: number) => void } = $props();

  const id = $derived(workspace.id);
  const text = (key: string, params?: Record<string, string | number>) =>
    (m as unknown as Record<string, (p?: Record<string, string | number>) => string>)[key](params);
  const opsLabel = (count: number) => text(opsKey(count, currentLocale.value), { count });

  let payees = $state<PayeeNode[] | null>(null);
  let failed = $state(false);
  let query = $state("");
  let toast = $state<ToastData | null>(null);
  let editing = $state<{ payee: PayeeNode; opener: HTMLElement | null } | null>(null);
  let confirming = $state<PayeeNode | null>(null);

  let newName = $state("");
  let newError = $state<string | null>(null);
  let creating = $state(false);
  let newInput = $state<HTMLInputElement>();

  const all = $derived(payees ?? []);
  const full = $derived(all.length >= PAYEES_MAX);
  const shown = $derived(searchPayees(all, query));
  const groups = $derived(groupByInitial(shown));
  const rail = $derived(all.length >= RAIL_FROM);
  const groupId = (letter: string) => `payee-group-${letter || "other"}`;
  const groupTitle = (letter: string) => letter || m.payee_group_other();

  $effect(() => {
    if (payees) oncount(payees.length);
  });

  async function load() {
    failed = false;
    const result = await api.fetchPayees(id).catch(() => null);
    if (!result) failed = true;
    else payees = result;
  }

  onMount(() => {
    load();
  });

  const say = (message: string) => (toast = plainToast(message));

  async function focusMain() {
    await tick();
    document.querySelector<HTMLElement>("main")?.focus();
  }

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (creating || !payees) return;
    newError = validatePayeeName(newName, payees);
    if (!newError) {
      creating = true;
      try {
        const out = await api.createPayee(id, cleanPayeeName(newName));
        if ("code" in out) newError = payeeErrorKey(out.code);
        else {
          payees = payeeSaved(payees, out.value);
          newName = "";
          query = "";
          say(m.payee_created({ name: out.value.name }));
        }
      } catch {
        newError = "payee_error_generic";
      } finally {
        creating = false;
      }
    }
    newInput?.focus();
  }

  async function rename(name: string): Promise<string | null> {
    if (!editing || !payees) return null;
    const { payee, opener } = editing;
    const out = await api.renamePayee(id, payee.id, name);
    if ("code" in out) return payeeErrorKey(out.code);
    payees = payeeSaved(payees, out.value);
    editing = null;
    say(m.payee_renamed());
    await tick();
    // The row may have moved: the focus follows it by id.
    (document.querySelector<HTMLElement>(`[data-payee="${out.value.id}"]`) ?? opener)?.focus();
    return null;
  }

  async function remove(): Promise<string | null> {
    if (!confirming || !payees) return null;
    const payee = confirming;
    const code = await api.deletePayee(id, payee.id);
    if (code) return payeeErrorKey(code);
    payees = payeeDeleted(payees, payee.id);
    confirming = null;
    editing = null;
    say(m.payee_deleted({ name: payee.name }));
    await focusMain();
    return null;
  }

  function closeSheet() {
    const opener = editing?.opener;
    editing = null;
    if (opener && document.contains(opener)) opener.focus();
  }

  function closeConfirm() {
    confirming = null;
  }

  /** A letter of the rail scrolls to its group and puts the focus on its first row. */
  async function goTo(letter: string) {
    const section = document.getElementById(groupId(letter));
    section?.scrollIntoView({ block: "start" });
    section?.querySelector<HTMLElement>("button.row")?.focus({ preventScroll: true });
  }
</script>

<section class="page panel" aria-busy={!payees && !failed}>
  <header class="head">
    <h1 class="title">{m.payee_page_title()}</h1>
    {#if payees}<span class="total" class:full title={m.payee_counter_label({ count: all.length, max: PAYEES_MAX })}>{all.length}/{PAYEES_MAX}</span>{/if}
  </header>

  {#if failed}
    <div class="state">
      <p class="alert alert-danger" role="alert">{m.payee_load_error()}</p>
      <button type="button" class="btn btn-secondary mt-3" onclick={load}>{m.payee_retry()}</button>
    </div>
  {:else if !payees}
    <p class="state muted" role="status">{m.payee_loading()}</p>
  {:else}
    <div class="bar">
      {#if full}
        <p class="note" role="status">{m.payee_limit_note()}</p>
      {:else}
        <form class="create" onsubmit={create} novalidate>
          <label class="sr-only" for="payee-new">{m.payee_new_label()}</label>
          <input id="payee-new" bind:this={newInput} bind:value={newName} class="input" type="text" autocomplete="off" placeholder={m.payee_new_placeholder()}
            data-invalid={newError ? "true" : undefined} aria-invalid={newError ? "true" : undefined} aria-describedby={newError ? "payee-new-error" : undefined}
            oninput={() => (newError = null)} />
          <button type="submit" class="btn btn-primary" disabled={creating}>{m.payee_add()}</button>
          {#if newError}<p id="payee-new-error" class="error" role="alert">{text(newError)}</p>{/if}
        </form>
      {/if}
      {#if all.length > 0}
        <div class="search">
          <label class="sr-only" for="payee-search">{m.payee_search_label()}</label>
          <input id="payee-search" bind:value={query} class="input" type="search" autocomplete="off" placeholder={m.payee_search_label()} />
        </div>
      {/if}
    </div>

    {#if all.length === 0}
      <div class="empty">
        <svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true" focusable="false"><circle cx="24" cy="24" r="18" fill="none" stroke="currentColor" stroke-width="2" /><circle cx="24" cy="24" r="8" fill="none" stroke="currentColor" stroke-width="2" /></svg>
        <h2 class="empty-title">{m.payee_empty_title()}</h2>
        <p class="muted">{m.payee_empty_text()}</p>
      </div>
    {:else if shown.length === 0}
      <p class="muted nomatch" role="status">{m.payee_no_match()}</p>
    {:else}
      <div class="body" class:with-rail={rail}>
        <div class="list" role="group" aria-label={m.payee_list_label()}>
          {#each groups as group (group.letter)}
            <section id={groupId(group.letter)} class="group" aria-labelledby="{groupId(group.letter)}-title">
              <div class="letter">
                <h2 id="{groupId(group.letter)}-title" class="letter-title">{groupTitle(group.letter)}</h2>
                <span class="letter-count" aria-label={m.payee_group_count({ count: group.payees.length })}>{group.payees.length}</span>
              </div>
              <ul class="rows">
                {#each group.payees as payee (payee.id)}
                  <li>
                    <button type="button" class="row" data-payee={payee.id} title={payee.name}
                      onclick={(e) => (editing = { payee, opener: e.currentTarget })}>
                      <span class="row-name">{payee.name}</span>
                      <span class="sr-only">{opsLabel(payee.operationCount)}</span>
                      <span class="count" aria-hidden="true">{payee.operationCount}</span>
                      <span class="chevron" aria-hidden="true">›</span>
                    </button>
                  </li>
                {/each}
              </ul>
            </section>
          {/each}
        </div>
        {#if rail}
          <nav class="rail" aria-label={m.payee_rail_label()}>
            {#each groups as group (group.letter)}
              <button type="button" aria-label={group.letter ? m.payee_rail_go({ letter: group.letter }) : m.payee_group_other()} onclick={() => goTo(group.letter)}>{group.letter || "#"}</button>
            {/each}
          </nav>
        {/if}
      </div>
    {/if}
  {/if}
</section>

{#if editing}
  {#key editing.payee.id}
    <PayeeSheet workspaceId={id} payee={editing.payee} others={all.filter((p) => p.id !== editing!.payee.id)} onsave={rename}
      ondelete={() => (confirming = editing!.payee)} onclose={closeSheet} />
  {/key}
{/if}

{#if confirming}
  {#key confirming.id}
    <PayeeDeleteDialog payee={confirming} onconfirm={remove} onclose={closeConfirm} />
  {/key}
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}

<style>
  .page { min-width: 0; max-width: 60rem; margin-inline: auto; }
  .head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-4); }
  .title { margin: 0; font-size: var(--text-xl); }
  .total { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-muted); }
  .total.full { color: var(--alert-danger); font-weight: var(--weight-semibold); }
  .state { padding: var(--space-4) 0; }
  .muted { color: var(--ink-muted); }
  .bar { display: grid; grid-template-columns: minmax(0, 26rem) minmax(0, 18rem); gap: var(--space-4); align-items: start; margin-bottom: var(--space-3); }
  .create { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .create .input { flex: 1 1 10rem; min-width: 0; }
  .input { min-height: 2.75rem; }
  .error { flex-basis: 100%; margin: 0; font-size: var(--text-sm); color: var(--alert-danger); }
  .note { margin: 0; padding: var(--space-3); font-size: var(--text-sm); color: var(--ink); border: 1px solid var(--line-strong); border-radius: var(--radius); }
  .nomatch { margin: var(--space-4) 0; font-size: var(--text-sm); }
  .empty { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; color: var(--ink-faint); }
  .empty-title { margin: 0; font-size: var(--text-lg); font-weight: var(--weight-medium); color: var(--ink); }
  .empty .muted { margin: 0; font-size: var(--text-sm); }
  .body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); align-items: start; }
  .body.with-rail { grid-template-columns: minmax(0, 1fr) 2rem; }
  .list { min-width: 0; border-top: 1px solid var(--line-strong); }
  .group { scroll-margin-top: var(--space-2); }
  .letter { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; min-height: 2rem; padding: 0 var(--space-3); color: var(--ink); background: var(--bg-sunken); border-bottom: 1px solid var(--line); }
  .letter-title { margin: 0; font-family: var(--font-mono); font-size: var(--text-xs); font-weight: var(--weight-semibold); text-transform: uppercase; }
  .letter-count { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-muted); }
  .rows { margin: 0; padding: 0; list-style: none; }
  .row { display: flex; width: 100%; min-width: 0; min-height: 3rem; align-items: center; gap: var(--space-3); padding: 0 var(--space-3); font: inherit; font-size: var(--text-sm); color: var(--ink); text-align: left; cursor: pointer; background: transparent; border: 0; border-bottom: 1px solid var(--line); }
  .row:hover { background: var(--bg-active); }
  .row:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .count { flex: none; font-family: var(--font-mono); font-size: var(--text-xs); font-variant-numeric: tabular-nums; color: var(--ink-muted); }
  .chevron { flex: none; color: var(--ink-muted); }
  .rail { position: sticky; top: var(--space-3); display: flex; flex-direction: column; max-height: calc(100dvh - 2rem); overflow-y: auto; scrollbar-width: none; }
  .rail::-webkit-scrollbar { display: none; }
  .rail button { min-width: 2rem; min-height: 1.75rem; padding: 0; font-family: var(--font-mono); font-size: var(--text-xs); font-weight: var(--weight-medium); color: var(--ink-muted); cursor: pointer; background: none; border: 0; }
  .rail button:hover { color: var(--ink); background: var(--bg-active); }
  .rail button:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }

  @media (max-width: 47.5rem) {
    .bar { grid-template-columns: minmax(0, 1fr); }
    .body.with-rail { grid-template-columns: minmax(0, 1fr) 1.75rem; gap: var(--space-1); }
    .rail button { min-width: 1.75rem; }
    .input { font-size: max(1rem, var(--text-sm)); }
  }
</style>
