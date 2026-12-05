<script lang="ts" generics="T">
  import { tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { filterFacet, type FacetOption, type FacetToken } from "../lib/facet";
  import { highlight } from "../lib/category-picker";
  import { swatchColor } from "../lib/workspace-menu";

  /**
   * A filter of the command bar (DESIGN.md, "Payees › Filters"): a token field holding the chosen value, and under it a
   * list unfolded in the flow on a phone, a panel on a wide screen. One component for the Category and the Payee
   * filters; its value is a list of tokens in the field, one at most for now. `options` gets what is typed.
   */
  let { id, label, placeholder, clearLabel, listLabel, mono = false, token, options, onchoose, onclear }: {
    id: string;
    label: string;
    /** The empty state ("All payees"), shown while there is no token. */
    placeholder: string;
    /** Name of the "×" button ("Clear: Payee"). */
    clearLabel: string;
    listLabel: string;
    /** The token text in mono (payees) or not (categories). */
    mono?: boolean;
    token: FacetToken | null;
    options: (query: string) => FacetOption<T>[];
    onchoose: (option: FacetOption<T>) => void;
    onclear: () => void;
  } = $props();

  let open = $state(false);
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

  async function show() {
    if (open) return;
    open = true;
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
    if (!open) open = true;
    void tick().then(reset);
  }

  function move(step: number) {
    if (!open) return void show();
    if (rows.length === 0) return;
    active = (active + step + rows.length) % rows.length;
    void tick().then(() => document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" }));
  }

  function choose(row: FacetOption<T>) {
    announcement = row.kind === "all" ? m.filter_unset() : m.filter_set({ name: row.label });
    hide();
    onchoose(row);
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
        if (query === "" && token) {
          event.preventDefault();
          clear();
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

<div class="tfilter" bind:this={root} data-open={open ? "" : undefined}>
  <span class="label" id="{id}-label">{label}</span>
  <div class="tfilter-box">
    {#if token}
      <span class="tfilter-token" data-mono={mono ? "" : undefined} title={token.label}>
        {#if token.swatch}<span class="dot" style:background-color={swatchColor(token.swatch)} aria-hidden="true"></span>
        {:else if token.none}<span class="dot tfilter-dot-none" aria-hidden="true"></span>{/if}
        <span class="tfilter-token-text">{#if token.parts}{token.parts[0]}<span aria-hidden="true">{" › "}</span><span class="sr-only">, </span>{token.parts[1]}{:else}{token.label}{/if}</span>
        <button type="button" class="tfilter-x" aria-label={clearLabel} onclick={clear}>×</button>
      </span>
    {/if}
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
      placeholder={token ? undefined : placeholder}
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
      <ul id={listId} class="tfilter-list" role="listbox" aria-label={listLabel}>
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
