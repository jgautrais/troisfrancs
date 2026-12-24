<script lang="ts" generics="T">
  import { tick } from "svelte";
  import { roomBelow } from "../actions/room-below";
  import { m } from "../paraglide/messages";
  import { filterFacet, type FacetOption, type FacetToken } from "../lib/facet";
  import { highlight } from "../lib/category-picker";
  import { swatchColor } from "../lib/workspace-menu";

  /**
   * A filter of the command bar (DESIGN.md, "Payees › Filters"): a token field holding the chosen value, and under it a
   * list unfolded in the flow on a phone, a panel on a wide screen. One component for the Category and the Payee
   * filters; its value is a list of tokens in the field. `token` holds one at most (Category, Payee); `tokens`, with
   * `multiple`, holds as many as chosen (Account): choosing a row toggles it and the list stays open, each token has its
   * own "×" (`onremove`). `options` gets what is typed.
   */
  let { id, label, placeholder, clearLabel, listLabel, token = null, tokens, multiple = false, removeLabel, options, onchoose, onclear, onremove }: {
    id: string;
    label: string;
    /** The empty state ("All payees"), shown while there is no token. */
    placeholder: string;
    /** Name of the "×" button ("Clear: Payee"). */
    clearLabel: string;
    listLabel: string;
    token?: FacetToken | null;
    tokens?: (FacetToken & { id: string })[];
    multiple?: boolean;
    /** Name of the "×" of one token of a multiple filter ("Remove: Courant"). */
    removeLabel?: (token: FacetToken) => string;
    options: (query: string) => FacetOption<T>[];
    onchoose: (option: FacetOption<T>) => void;
    onclear: () => void;
    /** Multiple only: a token's "×", or Backspace in the empty field (the last token). */
    onremove?: (token: FacetToken & { id: string }) => void;
  } = $props();

  const shownTokens = $derived<(FacetToken & { id?: string })[]>(multiple ? (tokens ?? []) : token ? [token] : []);

  let open = $state(false);
  let above = $state(false);
  let query = $state("");
  let active = $state(0);
  let announcement = $state("");
  let root = $state<HTMLDivElement>();
  let input = $state<HTMLInputElement>();

  const shown = $derived(filterFacet(options(query), query));
  const rows = $derived(shown.rows);
  const listId = $derived(`${id}-list`);
  const optionId = (row: FacetOption<T>) => `${id}-opt-${row.key}`;
  const activeId = $derived(open && rows[active] ? optionId(rows[active]) : undefined);

  function reset() {
    if (query.trim() === "") {
      const at = rows.findIndex((r) => r.checked);
      active = at >= 0 ? at : 0;
    } else active = 0;
  }

  function unfold() {
    if (open) return;
    open = true;
    if (!root) return;
    const box = root.getBoundingClientRect();
    above = roomBelow(box, root) < 240 && box.top > roomBelow(box, root);
  }

  async function show() {
    if (open) return;
    unfold();
    reset();
    await tick();
    document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" });
  }

  function hide() {
    open = false;
    query = "";
  }

  function oninput(event: Event) {
    query = (event.currentTarget as HTMLInputElement).value;
    unfold();
    void tick().then(reset);
  }

  function move(step: number) {
    if (!open) return void show();
    if (rows.length === 0) return;
    active = (active + step + rows.length) % rows.length;
    void tick().then(() => document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" }));
  }

  function choose(row: FacetOption<T>) {
    announcement = row.kind === "all" || (multiple && row.checked) ? m.filter_unset() : m.filter_set({ name: row.label });
    // A multiple filter stays open to pick the next one, but "All" resets it and closes.
    if (!multiple || row.kind === "all") hide();
    else query = "";
    onchoose(row);
    input?.focus();
  }

  function remove(t: FacetToken & { id?: string }) {
    announcement = m.filter_unset();
    hide();
    onremove?.(t as FacetToken & { id: string });
    input?.focus();
  }

  function clear() {
    announcement = m.filter_unset();
    hide();
    onclear();
    input?.focus();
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
        if (open) {
          event.preventDefault();
          if (rows[active]) choose(rows[active]);
        }
        return;
      case "Escape":
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          hide();
        }
        return;
      case "Tab":
        if (open) hide();
        return;
      case "Backspace":
        if (query === "" && shownTokens.length > 0) {
          event.preventDefault();
          if (multiple) remove(shownTokens[shownTokens.length - 1]);
          else clear();
        }
        return;
    }
  }

  function onwindowpointerdown(event: PointerEvent) {
    if (open && root && !root.contains(event.target as Node)) hide();
  }

  const parts = (text: string) => highlight(text, query);
</script>

<svelte:window onpointerdown={onwindowpointerdown} />

<div class="tfilter" bind:this={root} data-open={open ? "" : undefined} data-above={above ? "" : undefined}>
  <span class="label" id="{id}-label">{label}</span>
  <div class="tfilter-box" data-multiple={multiple ? "" : undefined}>
    {#each shownTokens as t (t.id ?? "token")}
      <span class="tfilter-token" title={t.label}>
        {#if t.swatch}<span class="dot" style:background-color={swatchColor(t.swatch)} aria-hidden="true"></span>
        {:else if t.none}<span class="dot tfilter-dot-none" aria-hidden="true"></span>{/if}
        <span class="tfilter-token-text">{#if t.parts}{t.parts[0]}<span aria-hidden="true">{" › "}</span><span class="sr-only">, </span>{t.parts[1]}{:else}{t.label}{/if}</span>
        <button type="button" class="tfilter-x" aria-label={multiple && removeLabel ? removeLabel(t) : clearLabel} onclick={() => (multiple ? remove(t) : clear())}>×</button>
      </span>
    {/each}
    <input
      bind:this={input}
      {id}
      class="tfilter-input"
      type="text"
      role="combobox"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      aria-labelledby="{id}-label"
      aria-expanded={open}
      aria-controls={listId}
      aria-autocomplete="list"
      aria-activedescendant={activeId}
      placeholder={shownTokens.length > 0 ? undefined : placeholder}
      value={query}
      enterkeyhint="done"
      {oninput}
      {onkeydown}
      onfocus={() => void show()}
      onclick={() => void show()}
    />
  </div>
  {#if open}
    <div class="tfilter-panel">
      <ul id={listId} class="tfilter-list" role="listbox" aria-label={listLabel} aria-multiselectable={multiple ? true : undefined}>
        {#each rows as row, index (row.key)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li id={optionId(row)} class="tfilter-row" role="option" aria-selected={row.checked} data-checked={row.checked ? "" : undefined} data-active={index === active ? "" : undefined}
            data-indent={row.indent ? "" : undefined} onmousedown={(e) => e.preventDefault()} onmousemove={() => (active = index)} onclick={() => choose(row)}>
            {#if row.swatch}<span class="dot" style:background-color={swatchColor(row.swatch)} aria-hidden="true"></span>
            {:else if row.kind === "none"}<span class="dot tfilter-dot-none" aria-hidden="true"></span>{/if}
            <span class="tfilter-name" title={row.label}>{#each parts(row.label) as part, i (i)}{#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
            {#if row.count !== undefined}<span class="tfilter-count">{row.count}</span>{/if}
            {#if row.checked}<span class="tfilter-tick" aria-hidden="true">✓</span>{/if}
          </li>
        {/each}
      </ul>
      {#if rows.length === 0}<p class="tfilter-note m-0">{m.filter_no_results()}</p>{/if}
      {#if shown.more > 0}<p class="tfilter-note m-0">{m.filter_more({ count: shown.more })}</p>{/if}
    </div>
  {/if}
  <p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</div>
