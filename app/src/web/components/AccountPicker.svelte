<script lang="ts">
  import { roomBelow } from "../actions/room-below";
  import { onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import type { Account } from "../lib/accounts";
  import { highlight, searchAccounts } from "../lib/account-picker";
  import { swatchColor } from "../lib/workspace-menu";

  /**
   * The account field of the operation dialog (DESIGN.md, "Account selector"): an ARIA combobox over the accounts
   * offered, with each account's colour and a search that ignores case and accents; a bottom sheet on a phone.
   * An account is always chosen: there is no "none" row and no "×". `accounts` is already limited to the compatible ones.
   */
  let {
    id,
    accounts,
    value = $bindable(),
    invalid = false,
    describedBy,
  }: {
    id: string;
    accounts: Account[];
    /** The id of the chosen account. */
    value: string;
    invalid?: boolean;
    describedBy?: string;
  } = $props();

  const listId = $derived(`${id}-list`);
  const optionId = (accountId: string) => `${id}-opt-${accountId}`;
  const fieldInput = () => document.getElementById(id) as HTMLInputElement | null;
  const sheetInput = () => document.getElementById(`${id}-sheet`) as HTMLInputElement | null;
  let open = $state(false);
  let query = $state("");
  let active = $state(0);
  let announcement = $state("");
  /** Phone width: the panel is a bottom sheet (DESIGN.md), decided by the viewport, not by the device. */
  let sheet = $state(false);
  let above = $state(false);
  let sheetBottom = $state(0);
  let root = $state<HTMLDivElement>();

  const rows = $derived(searchAccounts(accounts, query));
  const chosen = $derived(accounts.find((a) => a.id === value));
  const activeRow = $derived(rows[Math.min(active, Math.max(0, rows.length - 1))]);
  const activeId = $derived(open && activeRow ? optionId(activeRow.id) : undefined);
  const parts = (text: string) => highlight(text, query);
  const full = (a: Account) => `${a.name} (${a.currency})`;

  function resetActive() {
    if (query.trim() === "") {
      const at = rows.findIndex((a) => a.id === value);
      active = at >= 0 ? at : 0;
    } else active = 0;
  }

  async function show() {
    if (open) return;
    open = true;
    resetActive();
    await tick();
    if (sheet) sheetInput()?.focus();
    else placePanel();
    document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" });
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
    if (!open) void show();
    void tick().then(() => {
      resetActive();
      if (query.trim()) announcement = rows.length === 1 ? m.accpick_results_one({ count: 1 }) : m.accpick_results_many({ count: rows.length });
    });
  }

  function move(step: number) {
    if (!open) return void show();
    if (rows.length === 0) return;
    active = (active + step + rows.length) % rows.length;
    void tick().then(() => document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" }));
  }

  function choose(account: Account) {
    value = account.id;
    announcement = m.accpick_chosen({ name: full(account) });
    hide(true);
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
          if (activeRow) choose(activeRow);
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
</script>

<svelte:window onpointerdown={onwindowpointerdown} />

{#snippet label(text: string)}
  {#each parts(text) as part, i (i)}{#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
{/snippet}

{#snippet panelBody()}
  <ul id={listId} class="cpick-list" role="listbox" aria-label={m.operation_field_account()}>
    {#each rows as account, index (account.id)}
      {@const isChosen = account.id === value}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li id={optionId(account.id)} class="cpick-row" role="option" aria-selected={isChosen} data-active={index === active ? "" : undefined}
        title={full(account)} onmousedown={(e) => e.preventDefault()} onmousemove={() => (active = index)} onclick={() => choose(account)}>
        <span class="dot" style:background-color={swatchColor(account.color)} aria-hidden="true"></span>
        <span class="cpick-name">{@render label(account.name)}</span>
        <span class="cpick-meta font-mono">{account.currency}</span>
        {#if isChosen}<span class="cpick-tick" aria-hidden="true">✓</span>{/if}
      </li>
    {/each}
  </ul>
  {#if rows.length === 0}
    <p class="cpick-note m-0">{m.accpick_no_results({ query: query.trim() })}</p>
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
    placeholder={el === "sheet" ? m.accpick_placeholder() : ""}
    value={query}
    enterkeyhint="done"
    {oninput}
    {onkeydown}
    onfocus={() => !sheet && void show()}
    onclick={() => void show()}
  />
{/snippet}

<div class="cpick" bind:this={root} data-open={open ? "" : undefined} data-above={above ? "" : undefined}>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="cpick-field apick-field" data-invalid={invalid ? "true" : undefined} 
    onclick={(e) => {
      if (!(e.target as Element).closest("button")) {
        fieldInput()?.focus();
        void show();
      }
    }}>
    {#if chosen}
      <span class="apick-value" title={full(chosen)}>
        <span class="dot" style:background-color={swatchColor(chosen.color)} aria-hidden="true"></span>
        <span class="apick-name">{chosen.name}</span>
        <span class="apick-currency font-mono" aria-hidden="true">{chosen.currency}</span>
        <span class="sr-only">{m.accpick_chosen({ name: full(chosen) })}</span>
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
  <div class="cpick-sheet" role="dialog" aria-modal="true" aria-label={m.operation_field_account()} style:bottom="{sheetBottom}px">
    <div class="cpick-sheet-head">
      <h3 class="m-0 text-lg">{m.operation_field_account()}</h3>
      <button type="button" class="sheet-close" aria-label={m.accpick_sheet_close()} onclick={() => hide(true)}>×</button>
    </div>
    <div class="cpick-sheet-search">{@render comboInput("sheet")}</div>
    <div class="cpick-sheet-body">{@render panelBody()}</div>
  </div>
{/if}
