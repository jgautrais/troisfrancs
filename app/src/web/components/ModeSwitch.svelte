<script lang="ts">
  import { m } from "../paraglide/messages";

  /** The switch of a new item: a transaction or a transfer (offered on creation only). */
  let { asTransfer, onchoose }: { asTransfer: boolean; onchoose: (mode: "operation" | "transfer") => void } = $props();
</script>

  <fieldset class="sheet-wide mode-switch" data-testid="operation-mode">
    <legend class="label mb-2 p-0">{m.transfer_mode_label()}</legend>
    <div class="mode-options">
      <label class="mode-option">
        <input type="radio" name="operation-mode" value="operation" class="sr-only" checked={!asTransfer} onchange={() => onchoose("operation")} />
        <span>{m.transfer_mode_operation()}</span>
      </label>
      <label class="mode-option">
        <input type="radio" name="operation-mode" value="transfer" class="sr-only" checked={asTransfer} onchange={() => onchoose("transfer")} />
        <span>{m.transfer_mode_transfer()}</span>
      </label>
    </div>
  </fieldset>
