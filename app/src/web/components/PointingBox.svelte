<script lang="ts">
  /**
   * The pointing box of an operation row (DESIGN.md, "Pointing box"): a native checkbox, 44px hit area.
   * It shows the state it is given; a click only asks for the change through `onchange`, so the box turns
   * to the new state when the parent confirms it (and stays as it was when the save fails).
   */
  let { checked, busy = false, label, onchange }: {
    checked: boolean;
    /** True while the change is being saved. */
    busy?: boolean;
    /** Accessible name. */
    label: string;
    onchange: (next: boolean) => void;
  } = $props();

  function change(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    const next = input.checked;
    // The state shown stays the one given until the parent changes it.
    input.checked = checked;
    if (!busy) onchange(next);
  }
</script>

<span class="pointing-cell">
  <input type="checkbox" class="pointing-box" {checked} aria-label={label} aria-busy={busy ? "true" : undefined} data-busy={busy ? "true" : undefined} onchange={change} />
</span>
