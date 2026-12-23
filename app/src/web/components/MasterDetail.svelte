<script lang="ts">
  import type { Snippet } from "svelte";

  /**
   * The master/detail layout of the management pages (categories, accounts, payees): the list on the left (20rem, with the
   * page title and its counter), the selected item on the right. Under 47.5rem only one of the two shows, the list or
   * the detail (`pane`), and the detail has a back button. The page owns the selection (`?c=`, `?a=`, `?p=`).
   */
  let { title, counter = null, pane, hasDetail, backLabel, onback, busy = false, list, detail }: {
    title: string;
    /** "12/200" and its accessible name; `full` colours it when the limit is reached. */
    counter?: { text: string; label: string; full: boolean } | null;
    pane: "list" | "detail";
    /** False while there is nothing to show on the right (loading, an empty list): the right pane stays empty and unframed. */
    hasDetail: boolean;
    backLabel: string;
    onback: () => void;
    busy?: boolean;
    list: Snippet;
    detail: Snippet;
  } = $props();
</script>

<section class="page" data-pane={pane} aria-busy={busy}>
  <div class="list-pane panel">
    <header class="list-head">
      <h1 class="title">{title}</h1>
      {#if counter}<span class="total" class:full={counter.full} title={counter.label}>{counter.text}</span>{/if}
    </header>
    {@render list()}
  </div>

  <div class="detail-pane" class:panel={hasDetail}>
    {#if hasDetail}
      <button type="button" class="back" onclick={onback}>{backLabel}</button>
      {@render detail()}
    {/if}
  </div>
</section>

<style>
  .page { display: grid; grid-template-columns: 20rem minmax(0, 1fr); gap: var(--space-5); align-items: start; max-width: 60rem; margin-inline: auto; }
  .list-pane { position: sticky; top: calc(var(--space-3) + env(safe-area-inset-top, 0px)); display: flex; flex-direction: column; max-height: calc(100dvh - 2rem - env(safe-area-inset-top, 0px) - var(--bottom-clear)); min-height: 0; padding: 0; overflow-y: auto; }
  .list-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); padding: var(--space-4); }
  .title { margin: 0; font-size: var(--text-xl); }
  .total { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-muted); }
  .total.full { color: var(--alert-danger); font-weight: var(--weight-semibold); }
  .detail-pane { min-width: 0; }
  .back { display: none; }

  @media (max-width: 47.5rem) {
    .page { display: block; }
    .list-pane { position: static; max-height: none; overflow: visible; }
    .page[data-pane="list"] .detail-pane, .page[data-pane="detail"] .list-pane { display: none; }
    .back { display: inline-flex; min-height: 2.75rem; align-items: center; margin-bottom: var(--space-3); padding: 0 var(--space-3) 0 0; font: inherit; font-size: var(--text-sm); color: var(--ink); cursor: pointer; background: transparent; border: 0; }
  }
</style>
