<script lang="ts">
  import { tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { NO_CATEGORY } from "../lib/account-view";
  import type { CategoryNode } from "../lib/category-manage";
  import { facetRows, facetValue, type FacetRow } from "../lib/category-filter";
  import { swatchColor } from "../lib/workspace-menu";
  import type { View } from "../lib/account-view";

  /**
   * The category facet of the command bar (DESIGN.md, "Filters"): one button showing the current value and a menu of
   * radio rows; only the chosen category unfolds its subcategories. `onchange` gets the category value ("" all,
   * `NO_CATEGORY`, or an id) and the subcategory id.
   */
  let { tree, view, onchange }: { tree: CategoryNode[]; view: View; onchange: (category: string, subcategory: string) => void } = $props();

  let open = $state(false);
  let root = $state<HTMLDivElement>();
  let button = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();

  const value = $derived(facetValue(view, tree));
  const rows = $derived(facetRows(view, tree));
  const active = $derived(view.category !== "");

  const items = () => [...(menu?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];

  async function toggle() {
    open = !open;
    if (!open) return;
    await tick();
    const list = items();
    (list.find((el) => el.getAttribute("aria-checked") === "true") ?? list[0])?.focus();
    menu?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" });
  }

  function close(refocus = true) {
    open = false;
    if (refocus) button?.focus();
  }

  function choose(row: FacetRow) {
    close();
    if (row.kind === "all") onchange("", "");
    else if (row.kind === "none") onchange(NO_CATEGORY, "");
    else if (row.kind === "category") onchange(row.category.id, "");
    else onchange(row.category.id, row.subcategory.id);
  }

  function onmenukeydown(event: KeyboardEvent) {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (to: number) => {
      event.preventDefault();
      list[(to + list.length) % list.length]?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
        return go(at + 1);
      case "ArrowUp":
        return go(at - 1);
      case "Home":
        return go(0);
      case "End":
        return go(list.length - 1);
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        return close();
      case "Tab":
        return close(false);
    }
  }

  function onwindowpointerdown(event: PointerEvent) {
    if (open && root && !root.contains(event.target as Node)) close(false);
  }

  const rowLabel = (row: FacetRow) => (row.kind === "all" ? m.catfilter_all() : row.kind === "none" ? m.catfilter_none() : row.kind === "category" ? row.category.name : row.subcategory.name);
</script>

<svelte:window onpointerdown={onwindowpointerdown} />

<div class="cfilter" bind:this={root}>
  <span class="label" id="filter-category-label">{m.catfilter_label()}</span>
  <div class="cfilter-line">
    <button type="button" bind:this={button} class="cfilter-button" aria-haspopup="true" aria-expanded={open} aria-labelledby="filter-category-label filter-category-value" onclick={toggle}>
      {#if value.kind === "category"}
        <span class="dot" style:background-color={swatchColor(value.category.swatch)} aria-hidden="true"></span>
      {:else if value.kind === "none"}
        <span class="dot cfilter-dot-none" aria-hidden="true"></span>
      {/if}
      <span id="filter-category-value" class="cfilter-value">
        {#if value.kind === "all"}{m.catfilter_all()}{:else if value.kind === "none"}{m.catfilter_none()}{:else}{value.category.name}{#if value.subcategory}<span aria-hidden="true">{" › "}</span><span class="sr-only">, </span>{value.subcategory.name}{/if}{/if}
      </span>
      <span class="cfilter-chevron" aria-hidden="true"></span>
    </button>
    {#if active}
      <button type="button" class="cfilter-clear" aria-label={m.catfilter_clear()} onclick={() => onchange("", "")}>×</button>
    {/if}
  </div>
  {#if open}
    <div class="cfilter-menu" role="menu" aria-label={m.catfilter_menu()} bind:this={menu} onkeydown={onmenukeydown} tabindex="-1">
      {#each rows as row (row.kind + ("category" in row ? row.category.id : "") + ("subcategory" in row ? row.subcategory.id : ""))}
        <button type="button" role="menuitemradio" aria-checked={row.checked} class="cfilter-item" data-sub={row.kind === "subcategory" ? "" : undefined} data-checked={row.checked ? "" : undefined} onclick={() => choose(row)}>
          {#if row.kind === "category"}<span class="dot" style:background-color={swatchColor(row.category.swatch)} aria-hidden="true"></span>
          {:else if row.kind === "none"}<span class="dot cfilter-dot-none" aria-hidden="true"></span>{/if}
          <span class="cfilter-name">{rowLabel(row)}</span>
          {#if row.checked}<span class="cpick-tick" aria-hidden="true">✓</span>{/if}
        </button>
      {/each}
    </div>
  {/if}
</div>
