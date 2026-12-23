/** The list of accounts under Accounts in the side menu (DESIGN.md, "Side menu"): what it marks, and how it scrolls. */
import type { Route } from "./routes";

/** Kept by the device; unfolded when nothing is stored. */
export const ACCOUNT_LIST_FOLDED = "troisfrancs.side-accounts-folded";

/** Whether rows are hidden above and below; less than a pixel (zoom) does not count. */
export function cutEdges({ scrollTop, clientHeight, scrollHeight }: { scrollTop: number; clientHeight: number; scrollHeight: number }) {
  return { above: scrollTop >= 1, below: scrollHeight - clientHeight - scrollTop >= 1 };
}

/** The account whose row is the current page; null when the list does not show it, and the Accounts entry is then marked. */
export function markedRow(route: Route, ids: readonly string[], listShown: boolean): string | null {
  return listShown && route.page === "account" && ids.includes(route.accountId) ? route.accountId : null;
}

/** Where to scroll the list so that a row (its `top` in the list's content) is whole in view, moving as little as needed. */
export function revealScroll({ scrollTop, clientHeight }: { scrollTop: number; clientHeight: number }, row: { top: number; height: number }) {
  if (row.top < scrollTop) return row.top;
  return Math.max(scrollTop, row.top + row.height - clientHeight);
}
