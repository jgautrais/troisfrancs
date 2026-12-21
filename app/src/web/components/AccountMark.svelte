<script lang="ts">
  import type { ChartMark } from "../lib/balance-chart";

  /**
   * The mark of an Account in a legend or a bubble: a 12px shape (its rank picks the shape, see `accountMark`) in the colour of its
   * Swatch, filled, or hollow when the Account is hidden. The shape tells the Accounts apart when colour is not enough.
   */
  let { kind, color, hollow = false }: { kind: ChartMark; color: string; hollow?: boolean } = $props();

  type Shape = { form: "rect"; x: number; y: number; w: number } | { form: "circle"; cx: number; cy: number; r: number } | { form: "path"; d: string };
  const shape = $derived.by((): Shape => {
    const c = 6;
    const h = 5;
    if (kind === "square") return { form: "rect", x: c - h, y: c - h, w: 2 * h };
    if (kind === "circle") return { form: "circle", cx: c, cy: c, r: h };
    if (kind === "triangle") return { form: "path", d: `M${c},${c - h}L${c + h},${c + h}H${c - h}Z` };
    return { form: "path", d: `M${c},${c - h}L${c + h},${c}L${c},${c + h}L${c - h},${c}Z` };
  });
</script>

<svg class="am" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false" style:--c={color}>
  <g class:am-hollow={hollow}>
    {#if shape.form === "rect"}<rect x={shape.x} y={shape.y} width={shape.w} height={shape.w} rx="1" />
    {:else if shape.form === "circle"}<circle cx={shape.cx} cy={shape.cy} r={shape.r} />
    {:else}<path d={shape.d} />{/if}
  </g>
</svg>

<style>
  .am { flex: none; }
  .am g { fill: var(--c); stroke: var(--c); stroke-width: 1.5; }
  .am g.am-hollow { fill: none; }
</style>
