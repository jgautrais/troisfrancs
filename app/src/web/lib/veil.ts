/**
 * Takes the whole page off the document, so that nothing showing an amount is left in it, and puts it back as it was:
 * the nodes are kept, with what was typed in them.
 */
export function createVeil(doc: () => Document = () => document) {
  let held: { nodes: ChildNode[]; modals: HTMLDialogElement[]; focused: Element | null; scroll: number } | null = null;

  return {
    hide() {
      if (held) return;
      const { body } = doc();
      held = {
        // Read before the removal, which forgets them.
        modals: [...body.querySelectorAll<HTMLDialogElement>("dialog:modal")],
        focused: doc().activeElement,
        scroll: scrollY,
        nodes: [...body.childNodes],
      };
      for (const node of held.nodes) node.remove();
    },
    show() {
      if (!held) return;
      const { nodes, modals, focused, scroll } = held;
      held = null;
      doc().body.append(...nodes);
      // A dialog put back is no longer modal. Removing `open` says nothing to the page, unlike `close()`.
      for (const dialog of modals) {
        dialog.removeAttribute("open");
        dialog.showModal();
      }
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
      scrollTo({ top: scroll });
    },
  };
}
