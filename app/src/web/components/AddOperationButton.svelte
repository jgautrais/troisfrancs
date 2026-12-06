<script lang="ts">
  import { m } from "../paraglide/messages";

  /** The "Add" button of a page header, with the hint of its `n` shortcut (the page handles the key). */
  let { onclick }: { onclick: () => void } = $props();
</script>

<button type="button" class="btn btn-primary ml-auto gap-3" {onclick}>{m.operation_add()} <kbd class="kbd" aria-hidden="true">n</kbd></button>
