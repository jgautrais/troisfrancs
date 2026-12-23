/** The room between an element and what covers the bottom of the screen: the bottom bar, except inside a dialog, which lies over it. */
export function roomBelow(box: DOMRect, element: Element): number {
  const bar = element.closest("dialog") ? null : document.querySelector(".bottom-bar");
  return (bar ? bar.getBoundingClientRect().top : window.innerHeight) - box.bottom;
}
