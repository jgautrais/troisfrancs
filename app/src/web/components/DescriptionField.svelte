<script lang="ts">
  import { m } from "../paraglide/messages";
  import { DESCRIPTION_MAX } from "../lib/operation-form";
  import { fieldIds } from "./operation-dialog-ids";

  /** The description of an operation or a transfer, with its counter. */
  let { description = $bindable(), error, text }: {
    description: string;
    error: { key: string } | undefined;
    text: (key: string) => string;
  } = $props();
</script>

<div class="sheet-wide flex flex-col gap-2">
  <label class="label" for={fieldIds.description}>{m.operation_field_description()}</label>
  <div class="relative">
    <input id={fieldIds.description} class="input pr-16" bind:value={description} autocomplete="off"
      aria-invalid={error ? "true" : undefined}
      aria-describedby={error ? "operation-description-error" : undefined}
      data-invalid={error ? "true" : undefined} />
    <span class="counter" data-over={description.length > DESCRIPTION_MAX} aria-hidden="true">{m.operation_description_count({ count: description.length })}</span>
  </div>
  {#if error}<p id="operation-description-error" class="m-0 text-sm text-danger" role="alert">{text(error.key)}</p>{/if}
</div>
