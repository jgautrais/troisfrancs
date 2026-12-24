<script lang="ts">
  import { accountMark } from "../lib/balance-chart";
  import { swatchColor } from "../lib/workspace-menu";
  import { longPress } from "../lib/long-press";
  import AccountMark from "./AccountMark.svelte";

  /**
   * The legend of Accounts, which is also a filter: one toggle button per Account, with its mark (shape by rank in `accounts`, colour of
   * its Swatch), struck through and hollow when hidden. The last Account shown cannot be hidden (`aria-disabled`); the parent decides
   * what a refused toggle says. A long press, Shift+click or Shift+Enter asks for that Account alone (`onsolo`). Shared by the Balance chart and the Flow chart.
   */
  let { accounts, hidden, last, label, ontoggle, onsolo }: {
    accounts: readonly { id: string; name: string; swatch: string }[];
    hidden: ReadonlySet<string>;
    /** Only one Account is shown: its toggle is disabled. */
    last: boolean;
    label?: string;
    ontoggle: (id: string) => void;
    /** "Show only this one" (all of them again when it already is). Never called with a single Account. */
    onsolo: (id: string) => void;
  } = $props();

  const press = longPress((id) => {
    navigator.vibrate?.(8);
    onsolo(id);
  });
  /** The kind of the last pointer: the context menu is only blocked for a touch press. */
  let pointer = "mouse";

  $effect(() => {
    const other = (e: PointerEvent) => press.other(e.pointerId);
    window.addEventListener("pointerdown", other, true);
    return () => {
      window.removeEventListener("pointerdown", other, true);
      press.cancel();
    };
  });

  function onpointerdown(e: PointerEvent, id: string) {
    pointer = e.pointerType;
    if (e.isPrimary && e.button === 0 && accounts.length > 1) press.down(id, e.pointerId, e.clientX, e.clientY);
  }
  function onclick(e: MouseEvent, id: string) {
    if (press.swallows(id)) return;
    if (!e.shiftKey) ontoggle(id);
    else if (accounts.length > 1) onsolo(id);
  }
  function onkeydown(e: KeyboardEvent, id: string) {
    pointer = "mouse";
    if (e.key === "Enter" || e.key === " ") press.key();
    // Handled here, and its click prevented: not every browser gives that click the Shift key. Shift+Space goes through the click.
    if (e.key !== "Enter" || !e.shiftKey) return;
    e.preventDefault();
    if (!e.repeat && accounts.length > 1) onsolo(id);
  }
</script>

<ul class="al" aria-label={label}>
  {#each accounts as a, rank (a.id)}
    {@const off = hidden.has(a.id)}
    <li>
      <button type="button" class="al-toggle" class:al-off={off} aria-pressed={!off} aria-disabled={!off && last ? "true" : undefined}
        onclick={(e) => onclick(e, a.id)}
        onkeydown={(e) => onkeydown(e, a.id)}
        onpointerdown={(e) => onpointerdown(e, a.id)}
        onpointermove={(e) => press.move(e.pointerId, e.clientX, e.clientY)}
        onpointerup={(e) => press.end(e.pointerId)}
        onpointercancel={(e) => press.end(e.pointerId)}
        onpointerleave={(e) => press.end(e.pointerId)}
        oncontextmenu={(e) => pointer !== "mouse" && e.preventDefault()}
      >
        <AccountMark kind={accountMark(rank)} color={swatchColor(a.swatch)} hollow={off} />
        <span>{a.name}</span>
      </button>
    </li>
  {/each}
</ul>

<style>
  .al { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin: 0 0 var(--space-2) calc(-1 * var(--space-2)); padding: 0; list-style: none; font-size: var(--text-sm); color: var(--ink-body); }
  .al-toggle { position: relative; display: inline-flex; align-items: center; gap: var(--space-2); min-height: 28px; max-width: 100%; padding: 0 var(--space-2); border: 0; border-radius: var(--radius); background: transparent; color: var(--ink-body); font: inherit; cursor: pointer; touch-action: manipulation; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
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
