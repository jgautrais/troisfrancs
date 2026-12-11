<script lang="ts">
  import { m } from "../paraglide/messages";

  /** The recurrence mark of a row (DESIGN.md, "Recurrences"): the icon and its text for screen readers. */
  let { exception = false }: { exception?: boolean } = $props();
</script>

<svg class="recur-icon" data-testid="recur-icon" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" aria-hidden="true"><path d="M11.5 7a4.5 4.5 0 1 1-1.4-3.25" /><path d="M10.6 1v3h-3" /></svg><span class="sr-only">{m.recur_row_sr()}{exception ? m.recur_row_exception_sr() : ""}</span>
