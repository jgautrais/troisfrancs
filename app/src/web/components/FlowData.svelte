<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { DataTables } from "../lib/flow-format";

  /**
   * The "Données" of the Flow chart, both forms: a closed `details` holding two tables (the nodes, the ribbons), each in a focusable
   * scroll region. The figures arrive formatted (`dataTables` of `flow-format.ts`).
   */
  let { tables }: { tables: DataTables } = $props();

  const parts = $derived([
    { id: "nodes", title: m.flow_table_nodes() },
    { id: "links", title: m.flow_table_links() },
  ]);
</script>

<details class="fdt">
  <summary><span>{m.flow_data()}</span><span class="fdt-chev" aria-hidden="true"></span></summary>
  {#each parts as part (part.id)}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="fdt-scroll" role="region" tabindex="0" aria-label="{m.flow_data_region()} · {part.title}">
      <table>
        <caption class="sr-only">{part.title}</caption>
        <thead>
          {#if part.id === "nodes"}
            <tr>
              <th scope="col">{m.flow_col_node()}</th><th scope="col">{m.flow_col_type()}</th><th scope="col">{m.flow_col_amount()}</th><th scope="col">{m.flow_col_percent()}</th><th scope="col">{m.flow_col_planned()}</th>
            </tr>
          {:else}
            <tr><th scope="col">{m.flow_col_from()}</th><th scope="col">{m.flow_col_to()}</th><th scope="col">{m.flow_col_amount()}</th></tr>
          {/if}
        </thead>
        <tbody>
          {#if part.id === "nodes"}
            {#each tables.nodes as r, i (i)}
              <tr><th scope="row">{r.name}</th><td class="fdt-text">{r.type}</td><td>{r.amount}</td><td>{r.percent}</td><td>{r.planned}</td></tr>
            {/each}
          {:else}
            {#each tables.links as r, i (i)}
              <tr><th scope="row">{r.from}</th><td class="fdt-text">{r.to}</td><td>{r.amount}</td></tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </div>
  {/each}
</details>

<style>
  .fdt { min-width: 0; margin-top: var(--space-2); }
  .fdt summary { display: flex; align-items: center; padding: 0 var(--space-2); min-height: 44px; border-top: 1px solid var(--line); cursor: pointer; font: var(--text-xs) var(--font-mono); text-transform: uppercase; letter-spacing: var(--tracking-label); color: var(--ink); }
  .fdt summary:hover { background: var(--bg-active); }
  .fdt summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .fdt-chev { position: relative; flex: none; width: 1.5rem; height: 1.5rem; }
  .fdt-chev::before { content: ""; position: absolute; left: 50%; top: 50%; width: 0; height: 0; margin: -4px 0 0 -3px; border-block: 4px solid transparent; border-left: 6px solid currentColor; }
  .fdt[open] .fdt-chev { transform: rotate(90deg); }
  .fdt-scroll { max-width: 100%; max-height: 20rem; margin-top: var(--space-2); overflow: auto; border: 1px solid var(--line-strong); border-radius: var(--radius); font-size: var(--text-xs); }
  .fdt-scroll:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .fdt-scroll table { border-collapse: separate; border-spacing: 0; min-width: 100%; }
  .fdt-scroll th, .fdt-scroll td { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--line); text-align: right; font-family: var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; background: var(--bg-card); }
  .fdt-scroll thead th { position: sticky; top: 0; z-index: 2; background: var(--bg-sunken); }
  .fdt-scroll tbody th, .fdt-scroll thead th:first-child, .fdt-scroll td.fdt-text { text-align: left; font-family: var(--font-sans); }
  .fdt-scroll tbody th { font-weight: var(--weight-medium); }
</style>
