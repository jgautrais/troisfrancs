/** Choices that belong to the device rather than to the User (a folded menu): kept in the browser's storage. */
export const SIDE_MENU_FOLDED = "troisfrancs.side-menu-folded";

type Store = Pick<Storage, "getItem" | "setItem">;

const browserStore = (): Store => localStorage;

/** `fallback` when nothing readable is stored. The storage itself may be refused (private browsing, blocked cookies). */
export function readFlag(key: string, store: () => Store = browserStore, fallback = false): boolean {
  try {
    const value = store().getItem(key);
    return value === "1" ? true : value === "0" ? false : fallback;
  } catch {
    return fallback;
  }
}

export function writeFlag(key: string, value: boolean, store: () => Store = browserStore): void {
  try {
    store().setItem(key, value ? "1" : "0");
  } catch {
    // Refused: the choice then lasts as long as the page.
  }
}
