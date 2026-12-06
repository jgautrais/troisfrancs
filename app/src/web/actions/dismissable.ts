/**
 * Svelte action for a `<details>` menu: it closes on a press outside, when the focus leaves it, and on Escape
 * (focus goes back to its `<summary>`). Opening one dismissable menu closes the others, which native `<details>`
 * do not do. Lives here, not in `lib/`, because it touches the DOM.
 */
const menus = new Set<HTMLDetailsElement>();

// One observer for every menu, so that its records come in the order the menus were opened (a `toggle` event comes
// later, one task per menu: when two menus open within one task, the first one's event would close the second,
// which is the one that was opened last). The menu opened last stays open.
const observer = new MutationObserver((records) => {
  const last = records.findLast((record) => (record.target as HTMLDetailsElement).open);
  if (!last) return;
  for (const menu of menus) if (menu !== last.target) menu.open = false;
});

export function dismissable(node: HTMLDetailsElement) {
  menus.add(node);
  observer.observe(node, { attributes: true, attributeFilter: ["open"] });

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

  window.addEventListener("pointerdown", onPointerDown);
  node.addEventListener("focusout", onFocusOut);
  node.addEventListener("keydown", onKeydown);
  return {
    destroy() {
      menus.delete(node);
      if (menus.size === 0) observer.disconnect();
      window.removeEventListener("pointerdown", onPointerDown);
      node.removeEventListener("focusout", onFocusOut);
      node.removeEventListener("keydown", onKeydown);
    },
  };
}
