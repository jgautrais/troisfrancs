/**
 * The few things the shell and the pages tell each other, so that neither holds a reference to the other: "add a
 * transaction" (a button or the `n` key, heard by the one dialog of the application) and "the data changed" (the pages
 * and the navigation read again what they show, without reloading the document).
 */
import type { Filing } from "./category-manage";

export interface DataChange {
  /** The operation that was just added: its row flashes where it is listed. */
  flash?: string;
}

function channel<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    emit(value: T, from?: (value: T) => void) {
      for (const listener of [...listeners]) if (listener !== from) listener(value);
    },
    /** Listens; returns the function that stops. */
    on(listener: (value: T) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

const changes = channel<DataChange>();
const adds = channel<HTMLElement | null>();

export const onDataChanged = changes.on;

/** Tells every listener, except `from`: a page that made the change and has already read again. */
export const dataChanged = (change: DataChange = {}, from?: (change: DataChange) => void) => changes.emit(change, from);

const writes = channel<void>();

export const onWrote = writes.on;

/**
 * A page wrote something that moves balances, and reads again what it shows by itself: only what stands outside the page
 * (the side menu) has to know. `dataChanged` would make the other parts of the page read a second time.
 */
export const wrote = () => writes.emit();

export const onAddRequested = adds.on;

/** Asks for the creation of a transaction; `opener` takes the focus back when the dialog closes. */
export const requestAdd = (opener: HTMLElement | null = null) => adds.emit(opener);

/** The newest rows of the page, for the "Recent" groups of the selectors of a new transaction. */
export interface RecentRows {
  filings: readonly Filing[];
  payees: readonly { payeeId?: string | null }[];
}

const NO_ROWS: RecentRows = { filings: [], payees: [] };
let recent: (() => RecentRows) | null = null;

export function offerRecentRows(provider: () => RecentRows): () => void {
  recent = provider;
  return () => {
    if (recent === provider) recent = null;
  };
}

export const recentRows = (): RecentRows => recent?.() ?? NO_ROWS;
