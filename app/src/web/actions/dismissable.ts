/**
 * Svelte action for a `<details>` menu: it closes on a press outside, when the focus leaves it, and on Escape
 * (focus goes back to its `<summary>`). Opening one dismissable menu closes the others, which native `<details>`
 * do not do. Lives here, not in `lib/`, because it touches the DOM.
 */
const menus = new Set<HTMLDetailsElement>();

export function dismissable(node: HTMLDetailsElement) {
  menus.add(node);

  const close = () => {
    node.open = false;
  };
  const onPointerDown = (event: PointerEvent) => {
    if (node.open && !node.contains(event.target as Node)) close();
  };
  const onFocusOut = (event: FocusEvent) => {
    if (node.open && event.relatedTarget && !node.contains(event.relatedTarget as Node)) close();
  };
  const onKeydown = (event: KeyboardEvent) => {
    if (!node.open || event.key !== "Escape") return;
    close();
    node.querySelector<HTMLElement>("summary")?.focus();
  };
  const onToggle = () => {
    if (!node.open) return;
    for (const other of menus) if (other !== node) other.open = false;
  };

  window.addEventListener("pointerdown", onPointerDown);
  node.addEventListener("focusout", onFocusOut);
  node.addEventListener("keydown", onKeydown);
  node.addEventListener("toggle", onToggle);
  return {
    destroy() {
      menus.delete(node);
      window.removeEventListener("pointerdown", onPointerDown);
      node.removeEventListener("focusout", onFocusOut);
      node.removeEventListener("keydown", onKeydown);
      node.removeEventListener("toggle", onToggle);
    },
  };
}
