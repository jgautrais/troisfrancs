<script lang="ts">
  import { roomBelow } from "../actions/room-below";
  import { onMount, tick, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { createCategory, createSubcategory } from "../lib/categories-api";
  import { NOT_FILED, type CategoryNode, type Filing, type SubcategoryNode } from "../lib/category-manage";
  import { sortTree } from "../../shared/category-order";
  import type { Mark } from "../lib/category-mark";
  import {
    CATEGORIES_MAX,
    RECENT_MAX,
    backspace,
    buildPanel,
    choosableRows,
    filingOf,
    highlight,
    isChosen,
    markOf,
    rowKey,
    type Panel,
    type PanelRow,
  } from "../lib/category-picker";
  import { categoriesPath } from "../lib/routes";
  import CategoryMark from "./CategoryMark.svelte";

  /**
   * The one field of the operation dialog that files an operation (DESIGN.md, "Category selector"): an ARIA combobox
   * that searches both levels, creates a category or a subcategory on the fly, and becomes a bottom sheet on a phone.
   * `tree` and `filing` are owned by the dialog; `recent` lists the pairs of the newest operations.
   */
  let {
    id,
    workspaceId,
    tree = $bindable(),
    filing = $bindable(),
    recent,
    initialMark,
    invalid = false,
    describedBy,
    onchoose = () => {},
  }: {
    id: string;
    workspaceId: string;
    /** The category tree, null while it loads or when it could not be loaded. */
    tree: CategoryNode[] | null;
    filing: Filing;
    recent: Filing[];
    /** The mark of the stored filing, shown until the tree is there. */
    initialMark: Mark | null;
    invalid?: boolean;
    describedBy?: string;
    /** Every choice made here by the user (pick, clear, creation), even of the same value. */
    onchoose?: (filing: Filing) => void;
  } = $props();

  const listId = $derived(`${id}-list`);
  const optionId = (group: string, row: PanelRow) => `${id}-opt-${group}-${rowKey(row)}`;
  const initialFiling = untrack(() => filing);

  /** The input of the dialog's field (the sheet has its own, `${id}-sheet`). */
  const fieldInput = () => document.getElementById(id) as HTMLInputElement | null;
  const sheetInput = () => document.getElementById(`${id}-sheet`) as HTMLInputElement | null;
  let open = $state(false);
  let query = $state("");
  let active = $state(0);
  let busy = $state(false);
  let createError = $state<string | null>(null);
  let announcement = $state("");
  /** Phone width: the panel is a bottom sheet (DESIGN.md), decided by the viewport, not by the device. */
  let sheet = $state(false);
  let above = $state(false);
  let sheetBottom = $state(0);
  let root = $state<HTMLDivElement>();

  const loaded = $derived(tree !== null);
  const list = $derived(tree ?? []);
  const panel = $derived<Panel>(buildPanel(list, query, filing, recent.filter((f) => f.categoryId !== filing.categoryId || f.subcategoryId !== filing.subcategoryId).slice(0, RECENT_MAX), sheet));
  const rows = $derived(choosableRows(panel));
  const chosenMark = $derived.by<Mark | null>(() => {
    if (!filing.categoryId) return null;
    const found = tree ? markOf(tree, filing) : null;
    if (found) return { swatch: found.category.swatch, category: found.category.name, subcategory: found.subcategory?.name ?? null };
    return !tree && filing.categoryId === initialFiling.categoryId && filing.subcategoryId === initialFiling.subcategoryId ? initialMark : null;
  });
  const markName = (mark: Mark) => (mark.subcategory ? `${mark.category} › ${mark.subcategory}` : mark.category);
  const activeRow = $derived(rows[Math.min(active, Math.max(0, rows.length - 1))]);

  function set(next: Filing) {
    filing = next;
    onchoose(next);
  }

  function say(text: string) {
    announcement = text;
  }

  // Keep the highlighted row on the selected one when the panel opens, on the first otherwise.
  function resetActive() {
    if (query.trim() === "") {
      const at = rows.findIndex((r) => isChosen(r, filing));
      active = at >= 0 ? at : 0;
    } else {
      // Typing: the first match, not the creation row pinned above it (Enter must not create by accident).
      const first = rows.findIndex((r) => !r.kind.startsWith("create"));
      active = first >= 0 ? first : 0;
    }
  }

  async function show() {
    if (!loaded || open) return;
    open = true;
    resetActive();
    await tick();
    if (sheet) sheetInput()?.focus();
    else placePanel();
  }

  function placePanel() {
    if (!root) return;
    const box = root.getBoundingClientRect();
    above = roomBelow(box, root) < 240 && box.top > roomBelow(box, root);
  }

  function hide(refocus = false) {
    open = false;
    query = "";
    if (refocus) fieldInput()?.focus();
  }

  function oninput(event: Event) {
    query = (event.currentTarget as HTMLInputElement).value;
    createError = null;
    if (!open) void show();
    void tick().then(() => {
      resetActive();
      if (query.trim()) say(rows.length === 1 ? m.catpick_results_one({ count: 1 }) : m.catpick_results_many({ count: rows.length }));
    });
  }

  function move(step: number) {
    if (!open) return void show();
    if (rows.length === 0) return;
    active = (active + step + rows.length) % rows.length;
    void tick().then(() => document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" }));
  }

  const activeId = $derived.by(() => {
    if (!open || !activeRow) return undefined;
    const group = panel.groups.find((g) => g.rows.includes(activeRow));
    return group ? optionId(group.id, activeRow) : undefined;
  });

  function onkeydown(event: KeyboardEvent) {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        return move(1);
      case "ArrowUp":
        event.preventDefault();
        return move(-1);
      case "Enter":
        // The panel's choice, never the dialog's save (Ctrl+Enter and Cmd+Enter still save: the dialog handles them).
        if (open && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          if (activeRow) void choose(activeRow);
        }
        return;
      case "Escape":
        if (open) {
          // A second Escape closes the dialog.
          event.preventDefault();
          event.stopPropagation();
          hide(sheet);
        }
        return;
      case "Tab":
        if (open && !sheet) hide();
        return;
      case "Backspace":
        if (query === "" && filing.categoryId) {
          event.preventDefault();
          const next = backspace(filing);
          set(next);
          say(next.categoryId ? m.catpick_chosen({ name: tree ? markName(chosenMarkFor(next)) : "" }) : m.catpick_none());
        }
        return;
    }
  }

  function chosenMarkFor(f: Filing): Mark {
    const found = tree ? markOf(tree, f) : null;
    return found ? { swatch: found.category.swatch, category: found.category.name, subcategory: found.subcategory?.name ?? null } : { swatch: "slate", category: "", subcategory: null };
  }

  function clear() {
    set(NOT_FILED);
    query = "";
    say(m.catpick_none());
    fieldInput()?.focus();
  }

  function pick(next: Filing) {
    set(next);
    const mark = tree ? markOf(tree, next) : null;
    say(mark ? m.catpick_chosen({ name: markName({ swatch: "", category: mark.category.name, subcategory: mark.subcategory?.name ?? null }) }) : m.catpick_none());
    hide(true);
  }

  function replaceTree(next: CategoryNode[]) {
    tree = sortTree(next);
  }

  async function choose(row: PanelRow) {
    createError = null;
    const filed = filingOf(row);
    if (filed) return pick(filed);
    if (row.kind === "create-category") {
      busy = true;
      const out = await createCategory(workspaceId, { name: row.name, swatch: row.swatch }).catch(() => ({ code: "network" }));
      busy = false;
      if ("code" in out) return failCreate(out.code, row.name);
      replaceTree([...list, out.value]);
      set({ categoryId: out.value.id, subcategoryId: null });
      say(m.catpick_created_category({ name: out.value.name }));
      hide(true);
    } else if (row.kind === "create-path") {
      await createPath(row);
    } else if (row.kind === "create-subcategory") {
      busy = true;
      const out = await createSubcategory(workspaceId, row.category.id, row.name).catch(() => ({ code: "network" }));
      busy = false;
      if ("code" in out) return failCreate(out.code, row.name);
      replaceTree(list.map((c) => (c.id === row.category.id ? { ...c, subcategories: [...c.subcategories, out.value] } : c)));
      set({ categoryId: row.category.id, subcategoryId: out.value.id });
      say(m.catpick_created_subcategory({ name: out.value.name, category: row.category.name }));
      hide(true);
    }
  }

  async function createPath(row: Extract<PanelRow, { kind: "create-path" }>) {
    busy = true;
    const made = await createCategory(workspaceId, { name: row.category, swatch: row.swatch }).catch(() => ({ code: "network" }));
    if ("code" in made) {
      busy = false;
      return failCreate(made.code, row.category);
    }
    // The category exists from here on: keep it in the tree even if its subcategory then fails.
    const category = { ...made.value, subcategories: [] as SubcategoryNode[] };
    replaceTree([...list, category]);
    const out = await createSubcategory(workspaceId, category.id, row.name).catch(() => ({ code: "network" }));
    busy = false;
    if ("code" in out) {
      set({ categoryId: category.id, subcategoryId: null });
      return failCreate(out.code, row.name);
    }
    replaceTree([...list.filter((c) => c.id !== category.id), { ...category, subcategories: [out.value] }]);
    set({ categoryId: category.id, subcategoryId: out.value.id });
    say(m.catpick_created_subcategory({ name: out.value.name, category: category.name }));
    hide(true);
  }

  function failCreate(code: string, name: string) {
    createError = code === "name_taken" ? m.catpick_error_taken() : code === "limit_reached" ? m.catpick_limit_categories() : m.catpick_error_create();
    void name;
    (sheet ? sheetInput() : fieldInput())?.focus();
  }

  // Outside click closes the panel (a click inside the field or the panel does not).
  function onwindowpointerdown(event: PointerEvent) {
    if (open && !sheet && root && !root.contains(event.target as Node)) hide();
  }

  function placeSheet() {
    const v = window.visualViewport;
    sheetBottom = v ? Math.max(0, window.innerHeight - v.height - v.offsetTop) : 0;
  }

  onMount(() => {
    const phone = matchMedia("(max-width: 760px)");
    const follow = () => (sheet = phone.matches);
    follow();
    phone.addEventListener("change", follow);
    const v = window.visualViewport;
    v?.addEventListener("resize", placeSheet);
    v?.addEventListener("scroll", placeSheet);
    return () => {
      phone.removeEventListener("change", follow);
      v?.removeEventListener("resize", placeSheet);
      v?.removeEventListener("scroll", placeSheet);
    };
  });

  const subcount = (c: CategoryNode) => (c.subcategories.length === 1 ? m.catpick_subcount_one({ count: 1 }) : m.catpick_subcount_many({ count: c.subcategories.length }));
  const groupTitle = (group: Panel["groups"][number]) =>
    group.id === "chosen" ? group.title : group.id === "recent" ? m.catpick_group_recent() : group.id === "all" ? m.catpick_group_all() : group.id === "create" ? m.catpick_group_create() : null;
  const errorText = (code: string) => (code === "name_too_long" ? m.catpick_error_name_too_long() : code === "limit_categories" ? m.catpick_limit_categories() : m.catpick_limit_subcategories());
  const parts = (text: string) => highlight(text, query);
</script>

<svelte:window onpointerdown={onwindowpointerdown} />

{#snippet label(text: string)}
  {#each parts(text) as part, i (i)}{#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
{/snippet}

{#snippet optionBody(row: PanelRow, group: string)}
  {#if row.kind === "category"}
    <span class="dot" style:background-color="var(--swatch-{row.category.swatch})" aria-hidden="true"></span>
    <span class="cpick-name">{@render label(row.category.name)}</span>
    {#if group === "all"}<span class="cpick-meta">{subcount(row.category)}</span>{/if}
  {:else if row.kind === "subcategory"}
    <span class="dot" style:background-color="var(--swatch-{row.category.swatch})" aria-hidden="true"></span>
    <span class="cpick-name"><span class="text-ink-muted">{@render label(row.category.name)}</span><span class="text-ink-muted" aria-hidden="true">{" › "}</span>{@render label(row.subcategory.name)}</span>
  {:else if row.kind === "create-category"}
    <span class="cpick-plus" aria-hidden="true">+</span>
    <span class="cpick-name">{m.catpick_create_category({ name: row.name })}</span>
    <span class="cpick-meta"><span class="dot" style:background-color="var(--swatch-{row.swatch})" aria-hidden="true"></span> {m.catpick_new_category()}</span>
  {:else if row.kind === "create-path"}
    <span class="cpick-plus" aria-hidden="true">+</span>
    <span class="cpick-name">{m.catpick_create_category({ name: `${row.category} › ${row.name}` })}</span>
    <span class="cpick-meta"><span class="dot" style:background-color="var(--swatch-{row.swatch})" aria-hidden="true"></span> {m.catpick_new_category()}</span>
  {:else if row.kind === "create-subcategory"}
    <span class="cpick-plus" aria-hidden="true">+</span>
    <span class="cpick-name">{m.catpick_create_subcategory({ name: row.name, category: row.category.name })}</span>
    <span class="cpick-meta"><span class="dot" style:background-color="var(--swatch-{row.category.swatch})" aria-hidden="true"></span></span>
  {:else if row.kind === "clear"}
    <span class="cpick-name">{m.catpick_none()}</span>
  {/if}
{/snippet}

<!-- The rows with a subcategory count are those of the "all" group only (the chosen group lists subcategories). -->
{#snippet panelBody()}
  {#if panel.groups.length === 0 && panel.note === null}
    <p class="cpick-note m-0">{m.catpick_no_results({ query })}</p>
  {/if}
  <ul id={listId} class="cpick-list" role="listbox" aria-label={m.catpick_label()}>
    {#each panel.groups as group (group.id)}
      {@const title = groupTitle(group)}
      {#if title}<li class="cpick-group" role="presentation">{title}</li>{/if}
      {#each group.rows as row (rowKey(row))}
        {#if row.kind === "error"}
          <li class="cpick-error" role="presentation"><span role="alert">{errorText(row.code)}</span></li>
        {:else}
          {@const index = rows.indexOf(row)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li id={optionId(group.id, row)} class="cpick-row" role="option" aria-selected={isChosen(row, filing)} data-active={index === active ? "" : undefined}
            data-create={row.kind.startsWith("create") ? "" : undefined} data-all={group.id === "all" ? "" : undefined}
            onmousedown={(e) => e.preventDefault()} onmousemove={() => (active = index)} onclick={() => choose(row)}>
            {@render optionBody(row, group.id)}
            {#if isChosen(row, filing)}<span class="cpick-tick" aria-hidden="true">✓</span>{/if}
          </li>
        {/if}
      {/each}
    {/each}
  </ul>
  {#if panel.note === "no-results"}
    <p class="cpick-note m-0">{m.catpick_no_results({ query: query.trim() })}</p>
  {:else if panel.note === "no-categories"}
    <p class="cpick-note m-0"><span class="text-ink">{m.catpick_empty_title()}</span> <span class="text-ink-muted">{m.catpick_empty_help()}</span></p>
  {/if}
  {#if createError}<p class="cpick-note m-0 text-danger" role="alert">{createError}</p>{/if}
  <div class="cpick-foot">
    <a href={categoriesPath(workspaceId)} class="text-ink">{m.catpick_manage_footer()}</a>
    <span class="font-mono text-xs text-ink-muted">{list.length}/{CATEGORIES_MAX}</span>
  </div>
{/snippet}

{#snippet comboInput(el: "field" | "sheet")}
  <input
    id={el === "field" ? id : `${id}-sheet`}
    class="cpick-input"
    type="text"
    role="combobox"
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    aria-expanded={open && (el === "sheet") === sheet}
    aria-hidden={el === "field" && sheet && open ? "true" : undefined}
    tabindex={el === "field" && sheet && open ? -1 : undefined}
    aria-controls={listId}
    aria-autocomplete="list"
    aria-activedescendant={activeId}
    aria-invalid={invalid ? "true" : undefined}
    aria-describedby={describedBy}
    placeholder={el === "field" && chosenMark ? undefined : m.catpick_placeholder()}
    value={query}
    enterkeyhint="done"
    disabled={!loaded || busy}
    {oninput}
    {onkeydown}
    onfocus={() => !sheet && void show()}
    onclick={() => void show()}
  />
{/snippet}

<div class="cpick" bind:this={root} data-open={open ? "" : undefined} data-above={above ? "" : undefined}>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="cpick-field" data-invalid={invalid ? "true" : undefined} data-chosen={chosenMark ? "" : undefined}
    onclick={(e) => {
      if (!(e.target as Element).closest("button")) {
        fieldInput()?.focus();
        void show();
      }
    }}>
    {#if chosenMark}
      <span class="cpick-token">
        <CategoryMark mark={chosenMark} />
        <button type="button" class="cpick-x" aria-label={m.catpick_remove({ name: markName(chosenMark) })} onclick={clear}>×</button>
      </span>
    {/if}
    {@render comboInput("field")}
  </div>

  {#if open && !sheet}
    <div class="cpick-panel">{@render panelBody()}</div>
  {/if}

  <p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</div>

{#if open && sheet}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="cpick-veil" onclick={() => hide(true)}></div>
  <div class="cpick-sheet" role="dialog" aria-modal="true" aria-label={m.catpick_label()} style:bottom="{sheetBottom}px">
    <div class="cpick-sheet-head">
      <h3 class="m-0 text-lg">{m.catpick_label()}</h3>
      <button type="button" class="sheet-close" aria-label={m.catpick_sheet_close()} onclick={() => hide(true)}>×</button>
    </div>
    <div class="cpick-sheet-search">{@render comboInput("sheet")}</div>
    <div class="cpick-sheet-body">{@render panelBody()}</div>
  </div>
{/if}
