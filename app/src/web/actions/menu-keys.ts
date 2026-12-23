/**
 * Svelte action for a `<details>` menu of entries marked `data-item`: the arrows move between them (wrapping), Home and
 * End jump, and opening with an arrow lands on the current entry (else the first). Closing is `dismissable`'s job.
 */
import { nextIndex } from "../lib/workspace-menu";

export function menuKeys(node: HTMLDetailsElement) {
  const items = () => [...node.querySelectorAll<HTMLElement>("[data-item]")];

  const onKeydown = (event: KeyboardEvent) => {
    const fromSummary = (event.target as HTMLElement).tagName === "SUMMARY";
    if (fromSummary && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      node.open = true;
      queueMicrotask(() => {
        const list = items();
        (list.find((el) => el.getAttribute("aria-current") === "page") ?? list.find((el) => el.getAttribute("aria-current")) ?? list[0])?.focus();
      });
      return;
    }
    if (!node.open || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const list = items();
    list[nextIndex(list.indexOf(document.activeElement as HTMLElement), event.key, list.length)]?.focus();
  };

  node.addEventListener("keydown", onKeydown);
  return { destroy: () => node.removeEventListener("keydown", onKeydown) };
}
