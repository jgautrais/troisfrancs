<script lang="ts">
  import { accountMark } from "../lib/balance-chart";
  import { swatchColor } from "../lib/workspace-menu";
  import AccountMark from "./AccountMark.svelte";

  /**
   * The legend of Accounts, which is also a filter: one toggle button per Account, with its mark (shape by rank in `accounts`, colour of
   * its Swatch), struck through and hollow when hidden. The last Account shown cannot be hidden (`aria-disabled`); the parent decides
   * what a refused toggle says. Shared by the Balance chart and the Flow chart.
   */
  let { accounts, hidden, last, label, ontoggle }: {
    accounts: readonly { id: string; name: string; swatch: string }[];
    hidden: ReadonlySet<string>;
    /** Only one Account is shown: its toggle is disabled. */
    last: boolean;
    label?: string;
    ontoggle: (id: string) => void;
  } = $props();
</script>

<ul class="al" aria-label={label}>
  {#each accounts as a, rank (a.id)}
    {@const off = hidden.has(a.id)}
    <li>
      <button type="button" class="al-toggle" class:al-off={off} aria-pressed={!off} aria-disabled={!off && last ? "true" : undefined} onclick={() => ontoggle(a.id)}>
        <AccountMark kind={accountMark(rank)} color={swatchColor(a.swatch)} hollow={off} />
        <span>{a.name}</span>
      </button>
    </li>
  {/each}
</ul>

<style>
  .al { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin: 0 0 var(--space-2) calc(-1 * var(--space-2)); padding: 0; list-style: none; font-size: var(--text-sm); color: var(--ink-body); }
  .al-toggle { position: relative; display: inline-flex; align-items: center; gap: var(--space-2); min-height: 28px; max-width: 100%; padding: 0 var(--space-2); border: 0; border-radius: var(--radius); background: transparent; color: var(--ink-body); font: inherit; cursor: pointer; }
  .al-toggle > span:last-child { overflow-wrap: anywhere; text-align: left; text-decoration: underline transparent; text-underline-offset: 3px; text-decoration-thickness: 1px; }
  .al-toggle:hover { background: var(--bg-active); color: var(--ink); }
  .al-toggle:hover > span:last-child { text-decoration-color: currentColor; }
  .al-toggle:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  .al-toggle[aria-disabled="true"] { cursor: not-allowed; }
  .al-off { color: var(--ink-muted); }
  .al-off > span:last-child { text-decoration: line-through; }
  @media (pointer: coarse) {
    .al-toggle::after { content: ""; position: absolute; inset: -8px 0; }
    .al { gap: var(--space-2) var(--space-3); }
  }
</style>
