/**
 * Rows of the token filters of the command bar (DESIGN.md, "Payees › Filters"): the Category and the Payee filters
 * are one component, so their rows share one shape and one way to filter by what is typed.
 */
import { fold } from "./category-picker";

/** Rows past this number are announced ("12 more: keep typing"). */
export const FACET_MAX = 50;

export interface FacetOption<T = string> {
  key: string;
  /** "all" and "none" are the head rows, dropped while a query exists. */
  kind: "all" | "none" | "value";
  label: string;
  /** What the query is matched against (the label, or "Category › Subcategory"). */
  search: string;
  /** Operations carrying it, when known. */
  count?: number;
  /** Swatch key of a category dot. */
  swatch?: string;
  /** A subcategory row of the chosen category. */
  indent?: boolean;
  checked: boolean;
  value: T;
}

/** The chosen value as shown in the field: its text, and the category dot if any. */
export interface FacetToken {
  label: string;
  /** Text read before the label by a screen reader's separator ("Santé › Ostéo"): the two levels. */
  parts?: [string, string];
  swatch?: string;
  /** The "no category" dot (dashed). */
  none?: boolean;
}

/** The rows for what is typed: head rows dropped, case and accents ignored, rows starting with it first, 50 at most. */
export function filterFacet<T>(options: readonly FacetOption<T>[], query: string): { rows: FacetOption<T>[]; more: number } {
  const needle = fold(query.trim().replace(/\s+/g, " "));
  if (needle === "") {
    const rows = options.slice(0, FACET_MAX);
    return { rows: [...rows], more: options.length - rows.length };
  }
  const starts: FacetOption<T>[] = [];
  const inside: FacetOption<T>[] = [];
  for (const option of options) {
    if (option.kind !== "value") continue;
    const at = fold(option.search).indexOf(needle);
    if (at === 0) starts.push(option);
    else if (at > 0) inside.push(option);
  }
  const all = [...starts, ...inside];
  return { rows: all.slice(0, FACET_MAX), more: Math.max(0, all.length - FACET_MAX) };
}
