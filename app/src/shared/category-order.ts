import { SWATCHES } from "../server/swatches";

/**
 * The one display order of categories and subcategories. The server sorts with it and the interface never re-sorts.
 * Categories: swatch rank in the palette, then name without case nor accents. Subcategories: name alone.
 */
const collator = new Intl.Collator("en", { sensitivity: "base" });
const rank = (swatch: string) => {
  const i = (SWATCHES as readonly string[]).indexOf(swatch);
  return i === -1 ? SWATCHES.length : i;
};

const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name) || a.name.localeCompare(b.name);

export const compareSubcategories = byName;

export const compareCategories = (a: { name: string; swatch: string }, b: { name: string; swatch: string }) =>
  rank(a.swatch) - rank(b.swatch) || byName(a, b);

/** A sorted copy of a category tree, subcategories included. */
export function sortTree<C extends { name: string; swatch: string; subcategories: { name: string }[] }>(categories: readonly C[]): C[] {
  return [...categories].sort(compareCategories).map((c) => ({ ...c, subcategories: [...c.subcategories].sort(compareSubcategories) }));
}
