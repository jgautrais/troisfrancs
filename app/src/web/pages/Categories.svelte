<script lang="ts">
  import { onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import type { WorkspaceSummary } from "../lib/api";
  import {
    CATEGORIES_MAX,
    categoryDeleted,
    categoryErrorKey,
    categorySaved,
    nextSwatch,
    parseSelection,
    selectionAfterDelete,
    selectionSearch,
    subcategoryDeleted,
    subcategorySaved,
    type CategoryNode,
    type CategoryTree,
    type SubcategoryNode,
  } from "../lib/category-manage";
  import * as api from "../lib/categories-api";
  import { budgetLabel, budgetsLostWith, monthOf, targetOf } from "../lib/budgets-page";
  import { fetchBudgets } from "../lib/budgets-api";
  import { NO_CATEGORY } from "../lib/account-view";
  import { formatAmount } from "../../shared/money";
  import { localToday } from "../lib/today";
  import { categoriesPath } from "../lib/routes";
  import { operationsFilterHref } from "../lib/operations-link";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { plainToast, type ToastData } from "../lib/toast";
  import { swatchColor } from "../lib/workspace-menu";
  import CategoryDeleteDialog from "../components/CategoryDeleteDialog.svelte";
  import CategoryDetail from "../components/CategoryDetail.svelte";
  import NameForm from "../components/NameForm.svelte";
  import Toast from "../components/Toast.svelte";

  /** `oncount` tells the header menu how many categories there are, so it never counts them again. */
  let { workspace, oncount }: { workspace: WorkspaceSummary; oncount: (count: number) => void } = $props();

  const id = $derived(workspace.id);
  const text = (key: string, params?: Record<string, string | number>) =>
    (m as unknown as Record<string, (p?: Record<string, string | number>) => string>)[key](params);
  const isNarrow = () => matchMedia("(max-width: 47.5rem)").matches;

  let tree = $state<CategoryTree | null>(null);
  let failed = $state(false);
  /** The category of the address (`?c=`); on a wide screen the first one stands in when there is none. */
  let param = $state<string | null>(parseSelection(location.search));
  let toast = $state<ToastData | null>(null);
  let confirm = $state<{ level: "category" | "subcategory"; category: CategoryNode; sub?: SubcategoryNode; opener: HTMLElement; budgets: string[] } | null>(null);

  const categories = $derived(tree?.categories ?? []);
  const chosen = $derived(categories.find((c) => c.id === param) ?? null);
  const shown = $derived(chosen ?? categories[0] ?? null);
  const full = $derived(categories.length >= CATEGORIES_MAX);
  const free = $derived(nextSwatch(categories));
  const pane = $derived(chosen ? "detail" : "list");

  $effect(() => {
    if (tree) oncount(tree.categories.length);
  });

  /** "1 transaction", "12 transactions": zero is singular in French. */
  const opsLabel = (count: number) => text(count === 1 || (count === 0 && currentLocale.value === "fr") ? "category_ops_one" : "category_ops_many", { count });
  /** "1 subcategory", "12 subcategories": zero is singular in French. */
  const subsLabel = (count: number) => text(count === 1 || (count === 0 && currentLocale.value === "fr") ? "category_subs_one" : "category_subs_many", { count });
  const swatchName = (key: string) => text(`swatch_${key}`);

  /** Opens the confirmation; a category (or subcategory) that carries Budgets lists them, since they go with it. */
  async function askRemove(level: "category" | "subcategory", category: CategoryNode, sub: SubcategoryNode | undefined, opener: HTMLElement) {
    const all = await fetchBudgets(id).catch(() => null);
    const lost = budgetsLostWith(all ?? [], category, sub?.id);
    const locale = currentLocale.value;
    const budgets = lost.flatMap((b) => {
      const target = targetOf(b, categories);
      return target ? [budgetLabel(b, target, monthOf(localToday()), (minor, currency) => formatAmount(minor, locale, currency), { month: m.budget_per_month(), year: m.budget_per_year() })] : [];
    });
    confirm = { level, category, sub, opener, budgets };
  }

  async function load() {
    failed = false;
    const result = await api.fetchCategories(id).catch(() => null);
    if (!result) {
      failed = true;
      return;
    }
    tree = result;
    // An address naming a category that is gone drops it; a wide screen starts on the first one.
    if (!result.categories.some((c) => c.id === param)) param = null;
    if (param === null && !isNarrow() && result.categories[0]) param = result.categories[0].id;
    history.replaceState(null, "", categoriesPath(id) + selectionSearch(param));
  }

  onMount(() => {
    load();
  });

  function select(next: string | null, replace = false) {
    param = next;
    history[replace ? "replaceState" : "pushState"](null, "", categoriesPath(id) + selectionSearch(next));
    if (isNarrow()) focusMain();
  }

  const onpopstate = () => (param = parseSelection(location.search));

  async function focusMain() {
    await tick();
    document.querySelector<HTMLElement>("main")?.focus();
  }

  const say = (message: string) => (toast = plainToast(message));

  async function create(name: string) {
    if (!tree) return null;
    const out = await api.createCategory(id, { name, swatch: free });
    if ("code" in out) return categoryErrorKey(out.code, "category");
    tree = categorySaved(tree, out.value);
    // On a phone the list stays in view, ready for the next name.
    if (!isNarrow()) select(out.value.id);
    say(m.category_created({ name: out.value.name }));
    return null;
  }

  async function rename(category: CategoryNode, name: string) {
    const out = await api.updateCategory(id, category.id, { name });
    if ("code" in out) return categoryErrorKey(out.code, "category");
    tree = categorySaved(tree!, out.value);
    say(m.category_renamed());
    return null;
  }

  async function recolor(category: CategoryNode, swatch: string) {
    if (swatch === category.swatch) return;
    const out = await api.updateCategory(id, category.id, { swatch });
    if ("code" in out) {
      say(text(categoryErrorKey(out.code, "category")));
      return;
    }
    tree = categorySaved(tree!, out.value);
    say(m.category_color_saved());
  }

  async function addSub(category: CategoryNode, name: string) {
    const out = await api.createSubcategory(id, category.id, name);
    if ("code" in out) return categoryErrorKey(out.code, "subcategory");
    tree = subcategorySaved(tree!, out.value);
    say(m.subcategory_created({ name: out.value.name, parent: category.name }));
    return null;
  }

  async function renameSub(category: CategoryNode, sub: SubcategoryNode, name: string) {
    const out = await api.updateSubcategory(id, category.id, sub.id, name);
    if ("code" in out) return categoryErrorKey(out.code, "subcategory");
    tree = subcategorySaved(tree!, out.value);
    say(m.subcategory_renamed());
    return null;
  }

  async function remove(): Promise<string | null> {
    if (!confirm || !tree) return null;
    const { level, category, sub, opener } = confirm;
    const code = sub ? await api.deleteSubcategory(id, category.id, sub.id) : await api.deleteCategory(id, category.id);
    if (code) return categoryErrorKey(code, level);
    const name = sub ? sub.name : category.name;
    if (sub) {
      tree = subcategoryDeleted(tree, category.id, sub.id);
      confirm = null;
      await tick();
      // The row is gone: the focus goes to the main region, as for a category.
      (document.contains(opener) ? opener : document.querySelector<HTMLElement>("main"))?.focus();
      if (!document.contains(opener)) await focusMain();
    } else {
      const next = selectionAfterDelete(tree.categories, category.id);
      tree = categoryDeleted(tree, category.id);
      confirm = null;
      select(isNarrow() ? null : next, true);
      await focusMain();
    }
    say(m.category_deleted({ name }));
    return null;
  }

  function closeConfirm() {
    const opener = confirm?.opener;
    confirm = null;
    // Cancelled: the focus returns to the button that opened the dialog.
    if (opener && document.contains(opener)) opener.focus();
  }
</script>

<svelte:window {onpopstate} />

<section class="page" data-pane={pane} aria-busy={!tree && !failed}>
  <div class="list-pane panel">
    <header class="list-head">
      <h1 class="title">{m.category_page_title()}</h1>
      {#if tree}<span class="total" class:full title={m.category_counter_label({ count: categories.length, max: CATEGORIES_MAX })}>{categories.length}/{CATEGORIES_MAX}</span>{/if}
    </header>

    {#if failed}
      <div class="state">
        <p class="alert alert-danger" role="alert">{m.category_load_error()}</p>
        <button type="button" class="btn btn-secondary mt-3" onclick={load}>{m.category_retry()}</button>
      </div>
    {:else if !tree}
      <p class="state muted" role="status">{m.category_loading()}</p>
    {:else}
      <div class="create">
        {#if full}
          <p class="note" role="status">{m.category_limit_note()}</p>
        {:else}
          <NameForm id="cat-new" label={m.category_new_label()} placeholder={m.category_new_placeholder()} submit={m.category_add()} siblings={categories} clear onsubmit={create} />
          <p class="hint"><span class="dot" style:background-color={swatchColor(free)} aria-hidden="true"></span>{m.category_next_color({ color: swatchName(free).toLowerCase() })}</p>
        {/if}
      </div>

      {#if categories.length === 0}
        <div class="empty">
          <svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true" focusable="false"><circle cx="24" cy="24" r="18" fill="none" stroke="currentColor" stroke-width="2" /><circle cx="24" cy="24" r="8" fill="none" stroke="currentColor" stroke-width="2" /></svg>
          <h2 class="empty-title">{m.category_empty_title()}</h2>
          <p class="muted">{m.category_empty_text()}</p>
        </div>
      {/if}

      <ul class="list" aria-label={m.category_list_label()}>
        {#each categories as category (category.id)}
          <li>
            <button type="button" class="row" aria-current={chosen?.id === category.id ? "true" : undefined} onclick={() => select(category.id)}>
              <span class="dot" style:background-color={swatchColor(category.swatch)} aria-hidden="true"></span>
              <span class="row-name" title={category.name}>{category.name}</span>
              <span class="sr-only">{subsLabel(category.subcategories.length)}</span>
              <span class="count" aria-hidden="true">{category.subcategories.length}</span>
            </button>
          </li>
        {/each}
        {#if categories.length > 0}
          <li>
            <a class="row none" href={operationsFilterHref(id, { category: NO_CATEGORY })} title={m.category_none_hint()}>
              <span class="dot dashed" aria-hidden="true"></span>
              <span class="row-name">{m.category_none_title()}</span>
              <span class="sr-only">, {opsLabel(tree.uncategorizedCount)}</span>
            </a>
          </li>
        {/if}
      </ul>
    {/if}
  </div>

  <div class="detail-pane" class:panel={tree && categories.length > 0}>
    {#if tree && categories.length > 0}
      {#if chosen ?? shown}
        {@const category = (chosen ?? shown)!}
        <button type="button" class="back" onclick={() => select(null)}>{m.category_back()}</button>
        {#key category.id}
          <CategoryDetail {category} workspaceId={id} siblings={categories.filter((c) => c.id !== category.id)} {opsLabel}
            onrename={(name) => rename(category, name)} onrecolor={(swatch) => recolor(category, swatch)}
            onaddsub={(name) => addSub(category, name)} onrenamesub={(sub, name) => renameSub(category, sub, name)}
            onremove={(opener) => askRemove("category", category, undefined, opener)}
            onremovesub={(sub, opener) => askRemove("subcategory", category, sub, opener)} />
        {/key}
      {/if}
    {/if}
  </div>
</section>

{#if confirm}
  {#key confirm}
    <CategoryDeleteDialog level={confirm.level} name={confirm.sub?.name ?? confirm.category.name}
      operations={confirm.sub?.operationCount ?? confirm.category.operationCount} subcategories={confirm.category.subcategories.length}
      budgets={confirm.budgets} onconfirm={remove} onclose={closeConfirm} />
  {/key}
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}

<style>
  .page { display: grid; grid-template-columns: 20rem minmax(0, 1fr); gap: var(--space-5); align-items: start; max-width: 60rem; margin-inline: auto; }
  .list-pane { position: sticky; top: var(--space-3); display: flex; flex-direction: column; max-height: calc(100dvh - 2rem); min-height: 0; padding: 0; overflow-y: auto; }
  .list-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); padding: var(--space-4); }
  .title { margin: 0; font-size: var(--text-xl); }
  .total { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-muted); }
  .total.full { color: var(--alert-danger); font-weight: var(--weight-semibold); }
  .create { padding: var(--space-4); border-top: 1px solid var(--line-strong); }
  .hint { display: flex; align-items: center; gap: var(--space-2); margin: var(--space-2) 0 0; font-size: var(--text-xs); color: var(--ink-muted); }
  .note { margin: 0; font-size: var(--text-sm); color: var(--alert-danger); }
  .state { padding: var(--space-4); border-top: 1px solid var(--line-strong); }
  .muted { color: var(--ink-muted); }
  .list { margin: 0; padding: 0; list-style: none; }
  .row { display: flex; width: 100%; min-height: 2.75rem; align-items: center; gap: var(--space-3); padding: 0 var(--space-4) 0 calc(var(--space-4) - 3px); font: inherit; font-size: var(--text-sm); color: var(--ink); text-align: left; background: transparent; border: 0; border-left: 3px solid transparent; border-top: 1px solid var(--line); }
  button.row { cursor: pointer; }
  button.row:hover { background: var(--bg-active); }
  .row[aria-current="true"] { font-weight: var(--weight-semibold); background: var(--bg-active); border-left-color: var(--ink); }
  .row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .count { font-family: var(--font-mono); font-size: var(--text-xs); font-variant-numeric: tabular-nums; color: var(--ink-muted); }
  a.row { text-decoration: none; }
  a.row:hover { background: var(--bg-sunken); }
  a.row:hover .row-name { text-decoration: underline; }
  .none { color: var(--ink-muted); background: var(--bg-band); }
  .dot.dashed { background: transparent; border: 1px dashed var(--ink-muted); }
  .empty { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; color: var(--ink-faint); }
  .empty-title { margin: 0; font-size: var(--text-lg); font-weight: var(--weight-medium); color: var(--ink); }
  .empty .muted { margin: 0; font-size: var(--text-sm); }
  .detail-pane { min-width: 0; }
  .back { display: none; }

  @media (max-width: 47.5rem) {
    .page { display: block; }
    .list-pane { position: static; max-height: none; overflow: visible; }
    .page[data-pane="list"] .detail-pane, .page[data-pane="detail"] .list-pane { display: none; }
    .back { display: inline-flex; min-height: 2.75rem; align-items: center; margin-bottom: var(--space-3); padding: 0 var(--space-3) 0 0; font: inherit; font-size: var(--text-sm); color: var(--ink); cursor: pointer; background: transparent; border: 0; }
  }
</style>
