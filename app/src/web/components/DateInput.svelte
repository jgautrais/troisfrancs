<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import { datePicker } from "../actions/date-picker";

  /**
   * A date field (DESIGN.md, "Dates"): the browser's native `type="date"` field, so the calendar and the order of the
   * segments stay the browser's, in the box of the select menus with a calendar icon drawn at the end. A click anywhere
   * opens the calendar (`datePicker`). Every other attribute goes to the input.
   */
  let { value = $bindable(""), class: extra = "", ...rest }: Omit<HTMLInputAttributes, "type" | "value"> & { value?: string } = $props();
</script>

<span class="date-box {extra}">
  <input {...rest} type="date" class="input date-input" use:datePicker bind:value />
  <svg class="date-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    <rect x="2" y="3.5" width="12" height="10.5" fill="none" stroke="currentColor" stroke-width="1.5" />
    <path d="M2 7h12M5.5 1.75v3M10.5 1.75v3" fill="none" stroke="currentColor" stroke-width="1.5" />
  </svg>
</span>
