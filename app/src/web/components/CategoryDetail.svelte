<script lang="ts">
  import { m } from "../paraglide/messages";
  import { SUBCATEGORIES_MAX, type CategoryNode, type SubcategoryNode } from "../lib/category-manage";
  import { swatchColor } from "../lib/workspace-menu";
  import { operationsFilterHref } from "../lib/operations-link";
  import NameForm from "./NameForm.svelte";
  import SwatchPicker from "./SwatchPicker.svelte";

  /** The right pane: the selected category. Each callback answers null, or the message key of an error. */
  let { category, workspaceId, siblings, opsLabel, onrename, onrecolor, onaddsub, onrenamesub, onremove, onremovesub }: {
    category: CategoryNode;
    workspaceId: string;
    /** The other categories, for the uniqueness of the name. */
    siblings: { id: string; name: string }[];
    opsLabel: (count: number) => string;
    onrename: (name: string) => Promise<string | null>;
    onrecolor: (swatch: string) => void;
    onaddsub: (name: string) => Promise<string | null>;
    onrenamesub: (sub: SubcategoryNode, name: string) => Promise<string | null>;
    onremove: (opener: HTMLElement) => void;
    onremovesub: (sub: SubcategoryNode, opener: HTMLElement) => void;
  } = $props();

  let renaming = $state<string | null>(null);
  const full = $derived(category.subcategories.length >= SUBCATEGORIES_MAX);
  const short = (name: string) => (name.length > 30 ? `${name.slice(0, 29)}…` : name);

  async function renameSub(sub: SubcategoryNode, name: string) {
    const error = await onrenamesub(sub, name);
    if (!error) renaming = null;
    return error;
  }
</script>

<div class="detail">
  <header class="head">
    <span class="swatch" style:background-color={swatchColor(category.swatch)} aria-hidden="true"></span>
    <h2 class="name">{category.name}</h2>
    {#if category.operationCount > 0}
      <a class="count link" href={operationsFilterHref(workspaceId, { category: category.id })}>{opsLabel(category.operationCount)}</a>
    {:else}
      <span class="count">{opsLabel(category.operationCount)}</span>
    {/if}
  </header>

  <section class="section" aria-labelledby="cat-name-title">
    <h3 id="cat-name-title" class="label">{m.category_section_name()}</h3>
    <NameForm id="cat-name" label={m.category_name_label()} submit={m.category_save()} value={category.name} {siblings} ownId={category.id} onsubmit={onrename} />
  </section>

  <section class="section">
    <SwatchPicker name="category-color" legend={m.category_section_color()} value={category.swatch} onchoose={onrecolor} />
  </section>

  <section class="section" aria-labelledby="cat-sub-title">
    <div class="section-head">
      <h3 id="cat-sub-title" class="label">{m.subcategory_section()}</h3>
      <span class="count" class:full>{m.subcategory_counter({ count: category.subcategories.length, max: SUBCATEGORIES_MAX })}</span>
    </div>
    {#if category.subcategories.length === 0}
      <p class="none">{m.subcategory_none()}</p>
    {:else}
      <ul class="subs" aria-label={m.subcategory_list_label({ name: category.name })}>
        {#each category.subcategories as sub (sub.id)}
          <li class="sub">
            {#if renaming === sub.id}
              <NameForm id="sub-{sub.id}" label={m.subcategory_rename_label({ name: sub.name })} submit={m.category_save()} value={sub.name}
                siblings={category.subcategories} ownId={sub.id} autofocus oncancel={() => (renaming = null)} cancelLabel={m.subcategory_cancel()}
                onsubmit={(name) => renameSub(sub, name)} />
            {:else}
              <span class="sub-name" title={sub.name}>{sub.name}</span>
              {#if sub.operationCount > 0}
                <a class="count link" href={operationsFilterHref(workspaceId, { category: category.id, subcategory: sub.id })} aria-label={m.subcategory_ops_link({ ops: opsLabel(sub.operationCount), name: sub.name })}>{sub.operationCount}</a>
              {:else}
                <span class="count" aria-label={opsLabel(sub.operationCount)}>{sub.operationCount}</span>
              {/if}
              <span class="sub-actions">
                <button type="button" class="text-btn" aria-label={m.subcategory_rename_named({ name: sub.name })} onclick={() => (renaming = sub.id)}>{m.subcategory_rename()}</button>
                <button type="button" class="text-btn" aria-label={m.subcategory_delete_named({ name: sub.name })} onclick={(e) => onremovesub(sub, e.currentTarget)}>{m.subcategory_delete()}</button>
              </span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if full}
      <p class="note" role="status">{m.subcategory_limit_note()}</p>
    {:else}
      <NameForm id="sub-new" label={m.subcategory_new_label()} placeholder={m.subcategory_new_placeholder()} submit={m.category_add()} siblings={category.subcategories} clear onsubmit={onaddsub} />
    {/if}
  </section>

  <section class="section danger">
    <button type="button" class="btn btn-danger" onclick={(e) => onremove(e.currentTarget)}>{m.category_delete_button({ name: short(category.name) })}</button>
  </section>
</div>

<style>
  .detail { min-width: 0; }
  .head { display: flex; align-items: center; gap: var(--space-3); padding-bottom: var(--space-4); }
  .swatch { flex: none; width: 1.25rem; height: 1.25rem; border-radius: var(--radius); }
  .name { flex: 1; min-width: 0; margin: 0; font-size: var(--text-2xl); overflow-wrap: anywhere; }
  .count { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .link { color: var(--ink); text-decoration: underline; text-underline-offset: 2px; }
  .link:hover { background: var(--bg-active); }
  a.count.link:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .count.full { color: var(--alert-danger); font-weight: var(--weight-semibold); }
  .section { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-5) 0; border-top: 1px solid var(--line-strong); }
  .danger { align-items: flex-start; }
  .section-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); }
  .none, .note { margin: 0; color: var(--ink-muted); }
  .subs { margin: 0; padding: 0; list-style: none; }
  .sub { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); min-height: 2.75rem; border-bottom: 1px solid var(--line); }
  .sub-name { flex: 1 1 8rem; min-width: 0; overflow: hidden; color: var(--ink); text-overflow: ellipsis; white-space: nowrap; }
  .sub-actions { display: flex; gap: var(--space-1); }
  .text-btn { min-height: 2.75rem; padding: 0 var(--space-3); font: inherit; font-size: var(--text-sm); color: var(--ink); text-decoration: underline; cursor: pointer; background: transparent; border: 0; }
  .text-btn:hover { background: var(--bg-active); }
  @media (max-width: 47.5rem) {
    .sub-name { flex-basis: calc(100% - 4rem); }
    .sub-actions { flex-basis: 100%; }
  }
</style>
