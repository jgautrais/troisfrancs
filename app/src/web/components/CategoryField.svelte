<script lang="ts">
  import type { Snippet } from "svelte";
  import { m } from "../paraglide/messages";
  import type { CategoryNode, Filing } from "../lib/category-manage";
  import type { Mark } from "../lib/category-mark";
  import { categoriesPath } from "../lib/routes";
  import { fieldIds } from "./operation-dialog-ids";
  import CategoryPicker from "./CategoryPicker.svelte";

  /** The category of an operation: the selector, the link to the list of categories, the error of the field. */
  let { workspaceId, categories = $bindable(), filing = $bindable(), recent, initialMark, error, text, notice, onchoose, below }: {
    workspaceId: string;
    categories: CategoryNode[] | null;
    filing: Filing;
    recent: Filing[];
    initialMark: Mark | null;
    error: { key: string } | undefined;
    text: (key: string) => string;
    /** What the choice of a payee did to the category, or what is offered under it, read aloud; empty when there is nothing. */
    notice: string;
    onchoose: () => void;
    /** What goes under the field. */
    below?: Snippet;
  } = $props();
</script>

<div class="sheet-wide relative flex flex-col gap-2">
  <div class="flex items-center justify-between gap-3">
    <label class="label" for={fieldIds.category}>{m.catpick_label()}</label>
    <a class="cpick-manage" href={categoriesPath(workspaceId)}>{m.catpick_manage()}</a>
  </div>
  <CategoryPicker id={fieldIds.category} {workspaceId} bind:tree={categories} bind:filing {recent} {initialMark} {onchoose}
    invalid={!!error} describedBy={error ? "operation-category-error" : undefined} />
  <p class="sr-only" role="status" data-testid="category-notice">{notice}</p>
  {#if error}<p id="operation-category-error" class="m-0 text-sm text-danger" role="alert">{text(error.key)}</p>{/if}
  {@render below?.()}
</div>
