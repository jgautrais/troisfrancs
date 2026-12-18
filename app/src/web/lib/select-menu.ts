import { foldName } from "./unaccent";

/** One row of a `SelectMenu`: the value the page works with and the text shown. */
export interface SelectOption {
  value: string;
  label: string;
}

/** A key that moves the highlighted row of a short list: arrows wrap round, Home and End go to the ends. */
export function moveActive(count: number, active: number, key: string): number {
  if (count <= 0) return 0;
  switch (key) {
    case "ArrowDown":
      return (active + 1) % count;
    case "ArrowUp":
      return (active - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return active;
  }
}

const fold = (text: string) => foldName(text.trim());

/**
 * Typeahead: the row to highlight for the letters typed so far, or -1. A single letter (or the same letter repeated)
 * goes to the next row starting with it, after the highlighted one, so pressing it again cycles; several different
 * letters look for the first row starting with them, from the highlighted row on. Case and accents are ignored.
 */
export function typeaheadMatch(labels: string[], active: number, typed: string): number {
  const text = fold(typed);
  if (text === "" || labels.length === 0) return -1;
  const cycling = [...text].every((c) => c === text[0]);
  const needle = cycling ? text[0] : text;
  const start = cycling ? active + 1 : Math.max(active, 0);
  for (let step = 0; step < labels.length; step++) {
    const at = (start + step) % labels.length;
    if (fold(labels[at]).startsWith(needle)) return at;
  }
  return -1;
}

/** The index of the chosen value, or 0 when the value is not listed (the list opens on its first row). */
export function indexOfValue(options: SelectOption[], value: string): number {
  const at = options.findIndex((o) => o.value === value);
  return at >= 0 ? at : 0;
}
