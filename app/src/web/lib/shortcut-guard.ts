/**
 * Whether a key press may trigger a single-letter shortcut: no modifier, not already handled, not typed in a field
 * (a pointing box is a checkbox, so it does not count as a field), and no modal dialog open.
 */
export function shortcutAllowed(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return false;
  const target = event.target as HTMLElement | null;
  if (target?.closest?.("input:not(.pointing-box), select, textarea, [contenteditable]")) return false;
  return !document.querySelector("dialog[open]");
}
