/**
 * Whether the app draws its own calendar for date fields (DESIGN.md, "Dates"): with a mouse or a trackpad
 * (`pointer: fine`). Phones and tablets (`pointer: coarse`) keep the native picker, unchanged. The native calendar is kept
 * from opening by cancelling the `click` of the field (Chromium, WebKit and Firefox all open it from that click) and, in
 * Chromium and WebKit, by taking its button out of the field (CSS).
 */
export function customCalendar(): boolean {
  return typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches;
}

/**
 * Svelte action for `<input type="date">` where the native calendar stays (touch screens): a click anywhere in
 * the field opens the browser's calendar, not only the click on its small icon. Typing in the segments keeps working.
 * `showPicker()` is missing in some browsers and throws when it is not allowed (no user activation, a calendar already
 * open): then the field behaves as natively. Where the app draws its own calendar (`customCalendar`) it does nothing.
 * Lives here, not in `lib/`, because it touches the DOM.
 */
export function datePicker(node: HTMLInputElement) {
  const onclick = () => {
    if (customCalendar() || !("showPicker" in node) || node.disabled || node.readOnly) return;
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
