<script lang="ts">
  import { m } from "../paraglide/messages";
  import { markText, type Mark } from "../lib/category-mark";
  import { swatchColor } from "../lib/workspace-menu";

  /**
   * The mark of a category (DESIGN.md, "Category mark"): the square in the swatch, then "Category › Subcategory", the
   * parent muted. One element, with the full text in `title` and a hidden "Category: …". Never wraps: each name is
   * cut with an ellipsis, the parent first. `framed` draws the box of the list and the home page.
   */
  let { mark, framed = false }: { mark: Mark; framed?: boolean } = $props();
</script>

<span class="cmark" class:cmark-framed={framed} title={markText(mark)}>
  <span class="dot" style:background-color={swatchColor(mark.swatch)} aria-hidden="true"></span>
  <span class="cmark-parent" data-alone={mark.subcategory ? undefined : ""} aria-hidden="true">{mark.category}</span>
  {#if mark.subcategory}
    <span class="cmark-sep" aria-hidden="true">›</span>
    <span class="cmark-sub" aria-hidden="true">{mark.subcategory}</span>
  {/if}
  <span class="sr-only">{m.catmark_label({ name: markText(mark) })}</span>
</span>
