<script lang="ts">
  import { roomBelow } from "../actions/room-below";
  import { onMount, tick, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { createPayee, fetchPayees, type Payee } from "../lib/payees-api";
  import {
    PAYEES_MAX,
    buildPayeePanel,
    choosablePayeeRows,
    highlight,
    isChosenPayee,
    payeeRowKey,
    resolveCreation,
    withPayee,
    type PayeePanel,
    type PayeeRow,
  } from "../lib/payee-picker";
  import { payeesPath } from "../lib/routes";

  /**
   * The payee field of the operation dialog (DESIGN.md, "Payee selector"): an ARIA combobox that searches the whole
   * list on the client, creates a payee at once when nothing has that name, and becomes a bottom sheet on a phone.
   * `payees` is owned by the page (null until loaded: the picker loads it) and `payeeId` by the dialog.
   * With `creatable` false it only chooses among `payees`: no creation, no recent payees, no link to the management page.
   */
  let {
    id,
    workspaceId,
    payees = $bindable(),
    payeeId = $bindable(),
    initialName,
    recentIds,
    invalid = false,
    describedBy,
    creatable = true,
    label: fieldLabel = m.payee_label(),
    placeholder = m.payee_placeholder(),
    onpick = () => {},
  }: {
    id: string;
    workspaceId: string;
    /** The payees of the workspace in name order, null while they load or when they could not be loaded. */
    payees: Payee[] | null;
    payeeId: string | null;
    /** The name of the payee stored on the operation, shown until the list is there. */
    initialName: string | null;
    /** The payees of the newest operations of the page, for "Recent". */
    recentIds: string[];
    invalid?: boolean;
    describedBy?: string;
    creatable?: boolean;
    /** The name of the field, for its list and its sheet. */
    label?: string;
    placeholder?: string;
    /** The user changed the payee (`null`: removed it). Not called when the same one is chosen again. */
    onpick?: (payee: Payee | null) => void;
  } = $props();

  const listId = $derived(`${id}-list`);
  const optionId = (group: string, row: PayeeRow) => `${id}-opt-${group}-${payeeRowKey(row)}`;
  const initialId = untrack(() => payeeId);

  const fieldInput = () => document.getElementById(id) as HTMLInputElement | null;
  const sheetInput = () => document.getElementById(`${id}-sheet`) as HTMLInputElement | null;
  let open = $state(false);
  let query = $state("");
  let active = $state(0);
  let busy = $state(false);
  let loadFailed = $state(false);
  let createError = $state<string | null>(null);
  let announcement = $state("");
  /** Phone width: the panel is a bottom sheet (DESIGN.md), decided by the viewport, not by the device. */
  let sheet = $state(false);
  let above = $state(false);
  let sheetBottom = $state(0);
  let root = $state<HTMLDivElement>();

  const loaded = $derived(payees !== null);
  const list = $derived(payees ?? []);
  const chosenName = $derived.by<string | null>(() => {
    if (!payeeId) return null;
    const found = payees?.find((p) => p.id === payeeId);
    return found ? found.name : payeeId === initialId ? initialName : null;
  });
  const panel = $derived<PayeePanel>(buildPayeePanel(list, query, payeeId, recentIds, sheet && creatable, creatable));
  const rows = $derived(choosablePayeeRows(panel));
  const activeRow = $derived(rows[Math.min(active, Math.max(0, rows.length - 1))]);
  const activeId = $derived.by(() => {
    if (!open || !activeRow) return undefined;
    const group = panel.groups.find((g) => g.rows.includes(activeRow));
    return group ? optionId(group.id, activeRow) : undefined;
  });

  const say = (text: string) => (announcement = text);

  async function load() {
    loadFailed = false;
    const fresh = await fetchPayees(workspaceId).catch(() => null);
    if (fresh) payees = fresh;
    else loadFailed = true;
    return fresh;
  }

  /** The highlighted row: the chosen one without a query; with one, the first match (Enter must not create by accident). */
  function resetActive() {
    if (query.trim() === "") {
      const at = rows.findIndex((r) => isChosenPayee(r, payeeId));
      active = at >= 0 ? at : 0;
    } else {
      const first = rows.findIndex((r) => r.kind === "payee");
      active = first >= 0 ? first : 0;
    }
  }

  async function show() {
    if (open) return;
    if (!loaded) {
      if (loadFailed) void load();
      return;
    }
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
    createError = null;
    if (refocus) fieldInput()?.focus();
  }

  function oninput(event: Event) {
    query = (event.currentTarget as HTMLInputElement).value;
    createError = null;
    if (!open) void show();
    void tick().then(() => {
      resetActive();
      if (query.trim()) say(rows.length === 1 ? m.payee_results_one({ count: 1 }) : m.payee_results_many({ count: rows.length }));
    });
  }

  function move(step: number) {
    if (!open) return void show();
    if (rows.length === 0) return;
    active = (active + step + rows.length) % rows.length;
    void tick().then(() => document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" }));
  }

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
        if (query === "" && payeeId) {
          event.preventDefault();
          clear(false);
        }
        return;
    }
  }

  function set(payee: Payee | null) {
    const next = payee?.id ?? null;
    if (next === payeeId) return;
    payeeId = next;
    onpick(payee);
  }

  function clear(refocus = true) {
    set(null);
    query = "";
    say(m.payee_none_announce());
    if (refocus) fieldInput()?.focus();
  }

  function pick(payee: Payee) {
    set(payee);
    say(m.payee_chosen({ name: payee.name }));
    hide(true);
  }

  async function choose(row: PayeeRow) {
    createError = null;
    if (row.kind === "payee") return pick(row.payee);
    if (row.kind === "clear") {
      clear(false);
      return hide(true);
    }
    if (row.kind === "create") await create(row.name);
  }

  async function create(name: string) {
    busy = true;
    const out = await createPayee(workspaceId, name).catch(() => ({ code: "network" }));
    // A concurrent creation of the same name is not an error: take the payee that exists.
    const reloaded = "code" in out && out.code === "name_taken" ? await fetchPayees(workspaceId).catch(() => null) : null;
    busy = false;
    const payee = resolveCreation(out, name, reloaded);
    if (reloaded) payees = reloaded;
    if (!payee) {
      createError = "code" in out && out.code === "limit_reached" ? m.payee_limit() : m.payee_error_create();
      return void (sheet ? sheetInput() : fieldInput())?.focus();
    }
    if ("value" in out) {
      payees = withPayee(list, payee);
      say(m.payee_created({ name: payee.name }));
      set(payee);
      hide(true);
    } else {
      pick(payee);
    }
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
    if (!payees) void load();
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

  const groupTitle = (group: PayeePanel["groups"][number]) =>
    group.id === "recent" ? m.payee_group_recent() : group.id === "all" ? m.payee_group_all({ count: list.length }) : null;
  const errorText = (code: "name_too_long" | "limit_reached") => (code === "name_too_long" ? m.payee_error_name_too_long() : m.payee_limit());
  const parts = (text: string) => highlight(text, query);
</script>

<svelte:window onpointerdown={onwindowpointerdown} />

{#snippet label(text: string)}
  {#each parts(text) as part, i (i)}{#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
{/snippet}

{#snippet panelBody()}
  <ul id={listId} class="cpick-list" role="listbox" aria-label={fieldLabel}>
    {#each panel.groups as group (group.id)}
      {@const title = groupTitle(group)}
      {#if title}<li class="cpick-group" role="presentation">{title}</li>{/if}
      {#each group.rows as row (payeeRowKey(row))}
        {#if row.kind === "error"}
          <li class="cpick-error" role="presentation"><span role="alert">{errorText(row.code)}</span></li>
        {:else}
          {@const index = rows.indexOf(row)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li id={optionId(group.id, row)} class="cpick-row" role="option" aria-selected={isChosenPayee(row, payeeId)} data-active={index === active ? "" : undefined}
            data-create={row.kind === "create" ? "" : undefined}
            onmousedown={(e) => e.preventDefault()} onmousemove={() => (active = index)} onclick={() => choose(row)}>
            {#if row.kind === "payee"}
              <span class="cpick-name" title={row.payee.name}>{@render label(row.payee.name)}</span>
              {#if row.exists}<span class="cpick-meta">{m.payee_exists_tag()}</span>{/if}
              <span class="cpick-meta cpick-count font-mono">{row.payee.operationCount}</span>
            {:else if row.kind === "create"}
              <span class="cpick-plus" aria-hidden="true">+</span>
              <span class="cpick-name" title={row.name}>{m.payee_create({ name: row.name })}</span>
            {:else if row.kind === "clear"}
              <span class="cpick-name">{m.payee_none_announce()}</span>
            {/if}
            {#if isChosenPayee(row, payeeId)}<span class="cpick-tick" aria-hidden="true">✓</span>{/if}
          </li>
        {/if}
      {/each}
    {/each}
  </ul>
  {#if panel.more > 0}<p class="cpick-note m-0">{m.payee_more({ count: panel.more })}</p>{/if}
  {#if panel.note === "no-results"}
    <p class="cpick-note m-0">{m.payee_no_results()}</p>
  {:else if panel.note === "exists"}
    <p class="cpick-note m-0">{m.payee_exists_note()}</p>
  {:else if panel.note === "no-payees"}
    <p class="cpick-note m-0"><span class="text-ink">{m.payee_picker_empty()}</span> <span class="text-ink-muted">{m.payee_empty_help()}</span></p>
  {/if}
  {#if createError}<p class="cpick-note m-0 text-danger" role="alert">{createError}</p>{/if}
  {#if creatable}
    <div class="cpick-foot">
      <a href={payeesPath(workspaceId)} class="text-ink">{m.payee_manage()}</a>
      <span class="font-mono text-xs text-ink-muted">{list.length}/{PAYEES_MAX}</span>
    </div>
  {/if}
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
    title={el === "field" ? (chosenName ?? undefined) : undefined}
    placeholder={el === "field" && open && chosenName ? chosenName : placeholder}
    value={el === "field" && !open ? (chosenName ?? "") : query}
    enterkeyhint="done"
    disabled={busy || (!loaded && !loadFailed)}
    {oninput}
    {onkeydown}
    onfocus={() => !sheet && void show()}
    onclick={() => void show()}
  />
{/snippet}

<div class="cpick" bind:this={root} data-open={open ? "" : undefined} data-above={above ? "" : undefined}>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="cpick-field ppick-field" data-invalid={invalid ? "true" : undefined}
    onclick={(e) => {
      if (!(e.target as Element).closest("button")) {
        fieldInput()?.focus();
        void show();
      }
    }}>
    {@render comboInput("field")}
    {#if chosenName}
      <button type="button" class="cpick-x" aria-label={m.payee_remove({ name: chosenName })} onclick={() => clear()}>×</button>
    {/if}
  </div>
  {#if loadFailed}<p class="m-0 mt-1 text-sm text-danger" role="alert">{m.payee_error_load()}</p>{/if}

  {#if open && !sheet}
    <div class="cpick-panel">{@render panelBody()}</div>
  {/if}

  <p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</div>

{#if open && sheet}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="cpick-veil" onclick={() => hide(true)}></div>
  <div class="cpick-sheet" role="dialog" aria-modal="true" aria-label={fieldLabel} style:bottom="{sheetBottom}px">
    <div class="cpick-sheet-head">
      <h3 class="m-0 text-lg">{fieldLabel}</h3>
      <button type="button" class="sheet-close" aria-label={m.payee_sheet_close()} onclick={() => hide(true)}>×</button>
    </div>
    <div class="cpick-sheet-search">{@render comboInput("sheet")}</div>
    <div class="cpick-sheet-body">{@render panelBody()}</div>
  </div>
{/if}
