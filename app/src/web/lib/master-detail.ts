/** The master/detail pages (categories, accounts, payees): the selected item lives in the address, as `?c=`, `?a=` or `?p=`. */

/** The query parameter of each page. */
export const SELECTION_KEYS = { categories: "c", accounts: "a", payees: "p" } as const;

/** The item named by the address (`?<key>=<id>`), or null. */
export const parseSelectionParam = (search: string, key: string): string | null => new URLSearchParams(search).get(key) || null;

/** The query string naming an item: empty without one. */
export const selectionSearchParam = (key: string, id: string | null): string => (id ? `?${key}=${encodeURIComponent(id)}` : "");

/**
 * The item to select once the list is loaded: the one the address names; an id that names no item (deleted, unknown) is ignored,
 * and then a wide screen starts on the first item while a phone starts on the list.
 */
export function resolveSelection(items: readonly { id: string }[], param: string | null, narrow: boolean): string | null {
  if (param !== null && items.some((i) => i.id === param)) return param;
  return narrow ? null : (items[0]?.id ?? null);
}

/** The item to select once `deletedId` is gone: the next one, else the previous one, else none. */
export function selectionAfterDelete(items: readonly { id: string }[], deletedId: string): string | null {
  const index = items.findIndex((i) => i.id === deletedId);
  return (items[index + 1] ?? items[index - 1])?.id ?? null;
}
