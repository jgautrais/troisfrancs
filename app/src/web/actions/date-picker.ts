/**
 * Svelte action for `<input type="date">`: a click anywhere in the field opens the browser's calendar, not only the
 * click on its small icon. Typing in the segments keeps working. `showPicker()` is missing in some browsers and
 * throws when it is not allowed (no user activation, a calendar already open): then the field behaves as natively.
 * Lives here, not in `lib/`, because it touches the DOM.
 */
export function datePicker(node: HTMLInputElement) {
  const onclick = () => {
    if (!("showPicker" in node) || node.disabled || node.readOnly) return;
    try {
      node.showPicker();
    } catch {
      // Native behaviour stays: the icon and the keyboard still work.
    }
  };
  node.addEventListener("click", onclick);
  node.dataset.datePicker = "";
  return {
    destroy() {
      node.removeEventListener("click", onclick);
    },
  };
}
