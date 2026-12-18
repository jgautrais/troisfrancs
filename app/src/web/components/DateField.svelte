<script lang="ts">
  import DateInput from "./DateInput.svelte";
  import { fieldIds } from "./operation-dialog-ids";

  /** The date input of the dialog: the label says what the date is (the date, the first date of a rule, the next one). */
  let { date = $bindable(), label, wide, error, text }: {
    date: string;
    label: string;
    wide: boolean;
    error: { key: string } | undefined;
    text: (key: string) => string;
  } = $props();
</script>

<div class="sheet-cell" class:sheet-wide={wide}>
  <label class="label" for={fieldIds.date}>{label}</label>
  <div class="flex flex-col gap-2">
  <DateInput id={fieldIds.date} bind:value={date}
    aria-invalid={error ? "true" : undefined}
    aria-describedby={error ? "operation-date-error" : undefined}
    data-invalid={error ? "true" : undefined} />
  {#if error}<p id="operation-date-error" class="m-0 text-sm text-danger" role="alert">{text(error.key)}</p>{/if}
  </div>
</div>
