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
    payeeMerged,
    payeeSaved,
    searchPayees,
    validatePayeeName,
    type PayeeNode,
  } from "../lib/payee-manage";
  import * as api from "../lib/payees-api";
  import { defaultFiling } from "../lib/payee-default";
  import { fetchCategories } from "../lib/categories-api";
  import type { CategoryNode, Filing } from "../lib/category-manage";
  import { SELECTION_KEYS, parseSelectionParam, resolveSelection, selectionAfterDelete, selectionSearchParam } from "../lib/master-detail";
  import { payeesPath } from "../lib/routes";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { plainToast, type ToastData } from "../lib/toast";
  import { onDataChanged, wrote } from "../lib/app-events";
  import { latestOnly } from "../lib/latest";
  import PayeeDeleteDialog from "../components/PayeeDeleteDialog.svelte";
  import PayeeDetail from "../components/PayeeDetail.svelte";
  import PayeeMergeDialog from "../components/PayeeMergeDialog.svelte";
  import MasterDetail from "../components/MasterDetail.svelte";
  import Toast from "../components/Toast.svelte";
  import EmptyMark from "../components/EmptyMark.svelte";

  /** `oncount` tells the navigation how many payees there are, so it never counts them again. */
  let { workspace, oncount }: { workspace: WorkspaceSummary; oncount: (count: number) => void } = $props();

  const id = $derived(workspace.id);
  const text = (key: string, params?: Record<string, string | number>) =>
    (m as unknown as Record<string, (p?: Record<string, string | number>) => string>)[key](params);
  const opsLabel = (count: number) => text(opsKey(count, currentLocale.value), { count });

  let payees = $state<PayeeNode[] | null>(null);
  let failed = $state(false);
  /** The category tree, for the default category of the selected payee. */
  let categories = $state<CategoryNode[] | null>(null);
  let categoriesFailed = $state(false);
  /** By payee, the choice of default category not saved yet: its field shows it, and the last one wins. */
  let pendingDefaults = $state<Record<string, Filing | undefined>>({});
  let defaultError = $state<{ id: string; key: string } | null>(null);
  /** By payee, one save after the other. */
  const defaultSaves = new Map<string, Promise<void>>();
  let query = $state("");
  let toast = $state<ToastData | null>(null);
  /** The payee of the address (`?p=`); on a wide screen the first one stands in when there is none. */
  let param = $state<string | null>(parseSelectionParam(location.search, SELECTION_KEYS.payees));
  let confirming = $state<{ payee: PayeeNode; opener: HTMLElement } | null>(null);
  let merging = $state<{ payee: PayeeNode; opener: HTMLElement } | null>(null);
  /** The payee being merged, with the counts of the last read. */
  const mergeSource = $derived(merging ? (payees?.find((p) => p.id === merging!.payee.id) ?? merging.payee) : null);

  let newName = $state("");
  let newError = $state<string | null>(null);
  let creating = $state(false);
  let newInput = $state<HTMLInputElement>();

  const all = $derived(payees ?? []);
  const full = $derived(all.length >= PAYEES_MAX);
  const shown = $derived(searchPayees(all, query));
  const groups = $derived(groupByInitial(shown));
  const rail = $derived(all.length >= RAIL_FROM);
  const chosen = $derived(all.find((p) => p.id === param) ?? null);
  const current = $derived(chosen ?? all[0] ?? null);
  const pane = $derived(chosen ? "detail" : "list");
  const isNarrow = () => matchMedia("(max-width: 47.5rem)").matches;
  const groupId = (letter: string) => `payee-group-${letter || "other"}`;
  const groupTitle = (letter: string) => letter || m.payee_group_other();

  $effect(() => {
    if (payees) oncount(payees.length);
  });

  async function load() {
    failed = false;
    const result = await api.fetchPayees(id).catch(() => null);
    if (!result) failed = true;
    else {
      payees = result;
      // An address naming a payee that is gone drops it; a wide screen starts on the first one.
      param = resolveSelection(result, param, isNarrow());
      history.replaceState(null, "", payeesPath(id) + selectionSearchParam(SELECTION_KEYS.payees, param));
    }
  }

  function select(next: string | null, replace = false) {
    param = next;
    defaultError = null;
    history[replace ? "replaceState" : "pushState"](null, "", payeesPath(id) + selectionSearchParam(SELECTION_KEYS.payees, next));
    if (isNarrow()) focusMain();
  }

  const onpopstate = () => (param = parseSelectionParam(location.search, SELECTION_KEYS.payees));

  const nextRefresh = latestOnly();
  /** Reads the list again (counts, a new payee), keeping the selection and the search. */
  async function refresh() {
    const isLatest = nextRefresh();
    const result = await api.fetchPayees(id).catch(() => null);
    if (result && isLatest()) payees = result;
  }

  const nextTree = latestOnly();
  async function loadCategories() {
    const isLatest = nextTree();
    categoriesFailed = false;
    const tree = (await fetchCategories(id).catch(() => null))?.categories ?? null;
    if (!isLatest()) return;
    if (tree) categories = tree;
    else if (!categories) categoriesFailed = true;
  }

  onMount(() => {
    load();
    void loadCategories();
    return onDataChanged(() => {
      void (payees ? refresh() : load());
      void loadCategories();
    });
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
          // On a phone the list stays in view, ready for the next name.
          if (!isNarrow()) select(out.value.id);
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

  async function rename(payee: PayeeNode, name: string): Promise<string | null> {
    if (!payees) return null;
    const out = await api.renamePayee(id, payee.id, cleanPayeeName(name));
    if ("code" in out) return payeeErrorKey(out.code);
    payees = payeeSaved(payees, out.value);
    say(m.payee_renamed());
    return null;
  }

  /** A choice of default category, bound to the payee it was made on. */
  function setDefault(payeeId: string, filing: Filing) {
    defaultError = null;
    pendingDefaults[payeeId] = filing;
    defaultSaves.set(payeeId, (defaultSaves.get(payeeId) ?? Promise.resolve()).then(() => saveDefault(payeeId)));
  }

  /** Saves the last choice made on a payee, if it is still to be saved. */
  async function saveDefault(payeeId: string) {
    const filing = pendingDefaults[payeeId];
    const payee = payees?.find((p) => p.id === payeeId);
    if (!filing) return;
    const stored = payee && defaultFiling(payee, null);
    if (!stored || (stored.categoryId === filing.categoryId && stored.subcategoryId === filing.subcategoryId)) {
      pendingDefaults[payeeId] = undefined;
      return;
    }
    const out = await api.setPayeeDefault(id, payeeId, filing).catch(() => ({ code: "network" }));
    // A newer choice is waiting: it is the one to show and to answer for.
    const latest = pendingDefaults[payeeId] === filing;
    if ("value" in out) {
      if (payees) payees = payeeSaved(payees, out.value);
      if (latest) pendingDefaults[payeeId] = undefined;
      // The selector may have created a category: the navigation counts it again.
      wrote();
      say(m.payee_default_saved());
      return;
    }
    if (!latest) return;
    pendingDefaults[payeeId] = undefined;
    // The choice is gone: read the tree and the payees again.
    void loadCategories();
    void refresh();
    // Under the field while that payee is still open, in a message naming it otherwise.
    const open = isNarrow() ? chosen : current;
    if (open?.id === payeeId) defaultError = { id: payeeId, key: payeeErrorKey(out.code) };
    else say(m.payee_default_failed({ name: payee.name }));
  }

  async function remove(): Promise<string | null> {
    if (!confirming || !payees) return null;
    const { payee } = confirming;
    const code = await api.deletePayee(id, payee.id);
    if (code) return payeeErrorKey(code);
    const next = selectionAfterDelete(all, payee.id);
    payees = payeeDeleted(payees, payee.id);
    confirming = null;
    select(isNarrow() ? null : next, true);
    say(m.payee_deleted({ name: payee.name }));
    await focusMain();
    return null;
  }

  function openMerge(payee: PayeeNode, opener: HTMLElement) {
    merging = { payee, opener };
    // The confirmation announces what moves: read the counts again.
    void refresh();
  }

  async function merge(into: string): Promise<string | null> {
    const source = mergeSource;
    if (!source || !payees) return null;
    const out = await api.mergePayee(id, source.id, into);
    if ("code" in out) {
      // One of the two is gone: the list on screen is stale.
      if (out.code === "payee_not_found") void refresh();
      return payeeErrorKey(out.code);
    }
    payees = payeeMerged(payees, source.id, out.value);
    merging = null;
    query = "";
    select(out.value.id, true);
    say(m.payee_merged({ from: source.name, into: out.value.name }));
    await focusMain();
    return null;
  }

  // Cancelled: the focus returns to the button that opened the dialog.
  const giveBack = (opener?: HTMLElement) => {
    if (opener && document.contains(opener)) opener.focus();
  };

  function closeConfirm() {
    const opener = confirming?.opener;
    confirming = null;
    giveBack(opener);
  }

  function closeMerge() {
    const opener = merging?.opener;
    merging = null;
    giveBack(opener);
  }

  /** A letter of the rail scrolls to its group and puts the focus on its first row. */
  async function goTo(letter: string) {
    const section = document.getElementById(groupId(letter));
    section?.scrollIntoView({ block: "start" });
    section?.querySelector<HTMLElement>("button.row")?.focus({ preventScroll: true });
  }
</script>

<svelte:window {onpopstate} />

<MasterDetail title={m.payee_page_title()} counter={payees ? { text: `${all.length}/${PAYEES_MAX}`, label: m.payee_counter_label({ count: all.length, max: PAYEES_MAX }), full } : null}
  {pane} hasDetail={!!payees && !!current} backLabel={m.payee_back()} onback={() => select(null)} busy={!payees && !failed}>
  {#snippet list()}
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
          <EmptyMark name="payees" />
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
                      <button type="button" class="row" data-payee={payee.id} title={payee.name} aria-current={chosen?.id === payee.id ? "true" : undefined}
                        onclick={() => select(payee.id)}>
                        <span class="row-name">{payee.name}</span>
                        <span class="sr-only">{opsLabel(payee.operationCount)}</span>
                        <span class="count" aria-hidden="true">{payee.operationCount}</span>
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
  {/snippet}

  {#snippet detail()}
    {@const payee = current!}
    {#key payee.id}
      <PayeeDetail {payee} workspaceId={id} bind:categories {categoriesFailed} pendingDefault={pendingDefaults[payee.id]} defaultError={defaultError?.id === payee.id ? defaultError.key : null}
        onretry={loadCategories} ondefault={(filing) => setDefault(payee.id, filing)} siblings={all.filter((p) => p.id !== payee.id)} {opsLabel}
        onrename={(name) => rename(payee, name)} onmerge={(opener) => openMerge(payee, opener)} onremove={(opener) => (confirming = { payee, opener })} />
    {/key}
  {/snippet}
</MasterDetail>

{#if confirming}
  {#key confirming.payee.id}
    <PayeeDeleteDialog payee={confirming.payee} onconfirm={remove} onclose={closeConfirm} />
  {/key}
{/if}

{#if merging && mergeSource}
  {#key merging.payee.id}
    <PayeeMergeDialog workspaceId={id} payee={mergeSource} others={all.filter((p) => p.id !== merging?.payee.id)} onconfirm={merge} onclose={closeMerge} />
  {/key}
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}

<style>
  .state { padding: var(--space-4); border-top: 1px solid var(--line-strong); }
  .muted { color: var(--ink-muted); }
  .bar { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); border-top: 1px solid var(--line-strong); }
  .create { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .create .input { flex: 1 1 8rem; min-width: 0; }
  .input { min-height: 2.75rem; }
  .error { flex-basis: 100%; margin: 0; font-size: var(--text-sm); color: var(--alert-danger); }
  .note { margin: 0; font-size: var(--text-sm); color: var(--alert-danger); }
  .nomatch { margin: 0; padding: var(--space-4); font-size: var(--text-sm); }
  .empty { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; color: var(--ink-faint); }
  .empty-title { margin: 0; font-size: var(--text-lg); font-weight: var(--weight-medium); color: var(--ink); }
  .empty .muted { margin: 0; font-size: var(--text-sm); }
  .body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-1); align-items: start; }
  .body.with-rail { grid-template-columns: minmax(0, 1fr) 1.75rem; }
  .list { min-width: 0; border-top: 1px solid var(--line-strong); }
  .group { scroll-margin-top: var(--space-2); }
  .letter { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; min-height: 2rem; padding: 0 var(--space-4); color: var(--ink); background: var(--bg-sunken); border-bottom: 1px solid var(--line); }
  .letter-title { margin: 0; font-family: var(--font-mono); font-size: var(--text-xs); font-weight: var(--weight-semibold); text-transform: uppercase; }
  .letter-count { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-muted); }
  .rows { margin: 0; padding: 0; list-style: none; }
  .row { display: flex; width: 100%; min-width: 0; min-height: 2.75rem; align-items: center; gap: var(--space-3); padding: 0 var(--space-4) 0 calc(var(--space-4) - 3px); font: inherit; font-size: var(--text-sm); color: var(--ink); text-align: left; cursor: pointer; background: transparent; border: 0; border-left: 3px solid transparent; border-bottom: 1px solid var(--line); }
  .row:hover { background: var(--bg-active); }
  .row[aria-current="true"] { font-weight: var(--weight-semibold); background: var(--bg-active); border-left-color: var(--ink); }
  .row:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .count { flex: none; font-family: var(--font-mono); font-size: var(--text-xs); font-variant-numeric: tabular-nums; color: var(--ink-muted); }
  .rail { position: sticky; top: calc(var(--space-3) + env(safe-area-inset-top, 0px)); display: flex; flex-direction: column; max-height: calc(100dvh - 8rem - env(safe-area-inset-top, 0px) - var(--bottom-clear)); overflow-y: auto; scrollbar-width: none; }
  .rail::-webkit-scrollbar { display: none; }
  .rail button { min-width: 1.75rem; min-height: 1.75rem; padding: 0; font-family: var(--font-mono); font-size: var(--text-xs); font-weight: var(--weight-medium); color: var(--ink-muted); cursor: pointer; background: none; border: 0; }
  .rail button:hover { color: var(--ink); background: var(--bg-active); }
  .rail button:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }

  @media (max-width: 47.5rem) {
    /* The list scrolls with the page here (in its pane above): the letters stay below the status bar. */
    .letter { top: env(safe-area-inset-top, 0px); }
    .input { font-size: max(1rem, var(--text-sm)); }
  }
</style>
