<script lang="ts">
  import { roomBelow } from "../actions/room-below";
  import { onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { indexOfValue, moveActive, typeaheadMatch, type SelectOption } from "../lib/select-menu";

  /**
   * A choice among a few fixed rows (DESIGN.md, "Select menu"): a button that opens a short list, without search, in
   * place of a native `<select>`. A value is always chosen (no "×"); the chosen row carries a tick. The list is a panel
   * under the button on a wide screen and a bottom sheet on a phone. Same box as the token fields: `--control-h` in
   * the command bar, 2.75rem in a dialog, `compact` for the balance ticker.
   */
  let {
    id,
    label,
    labelledBy,
    options,
    value = $bindable(),
    onchange,
    compact = false,
    class: extra = "",
    describedBy,
  }: {
    id: string;
    /** The name of the choice, said by the list and titling the bottom sheet. */
    label: string;
    /** The id of the visible label element; without one, `label` is the accessible name. */
    labelledBy?: string;
    options: SelectOption[];
    value: string;
    /** Called with the new value when another row is chosen; the parent then owns `value` (no binding needed). */
    onchange?: (value: string) => void;
    compact?: boolean;
    /** Layout class of the root (width in a flex line). */
    class?: string;
    describedBy?: string;
  } = $props();

  const listId = $derived(`${id}-list`);
  const valueId = $derived(`${id}-value`);
  const nameId = $derived(labelledBy ?? `${id}-name`);
  const optionId = (index: number) => `${id}-opt-${index}`;
  const button = () => document.getElementById(id) as HTMLButtonElement | null;
  const listbox = () => document.getElementById(listId) as HTMLElement | null;

  let open = $state(false);
  let active = $state(0);
  /** Phone width: the list is a bottom sheet (DESIGN.md), decided by the viewport, not by the device. */
  let sheet = $state(false);
  let above = $state(false);
  /** The panel is wider than its button: it lines up on the right edge when it would leave the screen. */
  let end = $state(false);
  let root = $state<HTMLDivElement>();
  let typed = "";
  let typedAt = 0;

  const chosen = $derived(options.find((o) => o.value === value));
  const activeId = $derived(open && options.length > 0 ? optionId(active) : undefined);

  async function show() {
    if (open || options.length === 0) return;
    active = indexOfValue(options, value);
    open = true;
    await tick();
    if (!sheet && root) {
      const box = root.getBoundingClientRect();
      above = roomBelow(box, root) < 240 && box.top > roomBelow(box, root);
    }
    end = false;
    const panel = root?.querySelector(".sel-panel");
    if (panel && panel.getBoundingClientRect().right > window.innerWidth - 8) end = true;
    listbox()?.focus({ preventScroll: true });
    document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" });
  }

  function hide(refocus = false) {
    open = false;
    if (refocus) button()?.focus();
  }

  function choose(index: number) {
    const option = options[index];
    hide(true);
    if (!option || option.value === value) return;
    // With `onchange` the parent owns the value (an address, a filter): it comes back through `value`.
    if (onchange) onchange(option.value);
    else value = option.value;
  }

  function scrollToActive() {
    void tick().then(() => document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" }));
  }

  /** The letters typed within a second make one search. */
  function type(key: string) {
    const now = Date.now();
    typed = now - typedAt > 1000 ? key : typed + key;
    typedAt = now;
    const at = typeaheadMatch(options.map((o) => o.label), open ? active : indexOfValue(options, value), typed);
    if (at < 0) return;
    active = at;
    if (open) scrollToActive();
    else {
      // Closed: like a native list, the letter changes the value at once.
      choose(at);
    }
  }

  function onbuttonkeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      void show();
    } else if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) type(event.key);
  }

  function onlistkeydown(event: KeyboardEvent) {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End":
        event.preventDefault();
        active = moveActive(options.length, active, event.key);
        return scrollToActive();
      case "Enter":
      case " ":
        // The row's choice, never the dialog's save (Ctrl+Enter and Cmd+Enter still save: the dialog handles them).
        if (event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        return choose(active);
      case "Escape":
        // A second Escape closes the dialog.
        event.preventDefault();
        event.stopPropagation();
        return hide(true);
      case "Tab":
        return hide(true);
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) type(event.key);
    }
  }

  // A press outside the button and its list closes the list.
  function onwindowpointerdown(event: PointerEvent) {
    if (open && !sheet && root && !root.contains(event.target as Node)) hide();
  }

  onMount(() => {
    const phone = matchMedia("(max-width: 760px)");
    const follow = () => (sheet = phone.matches);
    follow();
    phone.addEventListener("change", follow);
    return () => phone.removeEventListener("change", follow);
  });
</script>

<svelte:window onpointerdown={onwindowpointerdown} />

{#snippet rows()}
  <ul id={listId} class="sel-list" role="listbox" tabindex="-1" aria-label={label} aria-activedescendant={activeId} onkeydown={onlistkeydown}>
    {#each options as option, index (option.value)}
      {@const isChosen = option.value === value}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li id={optionId(index)} class="sel-row" role="option" aria-selected={isChosen} data-value={option.value}
        data-checked={isChosen ? "" : undefined} data-active={index === active ? "" : undefined}
        onmousedown={(e) => e.preventDefault()} onmousemove={() => (active = index)} onclick={() => choose(index)}>
        <span class="sel-name" title={option.label}>{option.label}</span>
        {#if isChosen}<span class="sel-tick" aria-hidden="true">✓</span>{/if}
      </li>
    {/each}
  </ul>
{/snippet}

<div class="sel {extra}" bind:this={root} data-open={open ? "" : undefined} data-above={above ? "" : undefined} data-end={end ? "" : undefined} data-compact={compact ? "" : undefined}>
  {#if !labelledBy}<span id="{id}-name" class="sr-only">{label}</span>{/if}
  <button type="button" {id} class="input sel-button" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
    aria-labelledby="{nameId} {valueId}" data-value={value} aria-describedby={describedBy}
    onclick={() => (open ? hide() : void show())} onkeydown={onbuttonkeydown}>
    <span id={valueId} class="sel-value">{chosen?.label ?? ""}</span>
    <svg class="sel-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M2 4.25 6 8.25 10 4.25" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" /></svg>
  </button>

  {#if open && !sheet}
    <div class="sel-panel">{@render rows()}</div>
  {/if}

  {#if open && sheet}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="cpick-veil" onclick={() => hide(true)}></div>
    <div class="cpick-sheet" role="dialog" aria-modal="true" aria-label={label}>
      <div class="cpick-sheet-head">
        <h3 class="m-0 text-lg">{label}</h3>
        <button type="button" class="sheet-close" aria-label={m.select_sheet_close()} onclick={() => hide(true)}>×</button>
      </div>
      <div class="cpick-sheet-body">{@render rows()}</div>
    </div>
  {/if}
</div>
