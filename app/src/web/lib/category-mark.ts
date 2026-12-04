/** What a row of the list carries of its category (the names and the colour come joined with the operation). */
export interface CategoryLabel {
  categoryId: string | null;
  subcategoryId: string | null;
  categoryName: string | null;
  categorySwatch: string | null;
  subcategoryName: string | null;
}

export interface Mark {
  /** Swatch key of the category (a subcategory inherits it). */
  swatch: string;
  category: string;
  subcategory: string | null;
}

/** The mark of an operation, null when it has no category: the cell then stays empty. */
export function markOfRow(row: CategoryLabel): Mark | null {
  if (!row.categoryName || !row.categorySwatch) return null;
  return { swatch: row.categorySwatch, category: row.categoryName, subcategory: row.subcategoryName || null };
}

/** "Santé › Pharmacie", or "Santé": the full text of the mark (title and screen readers). */
export const markText = (mark: Mark): string => (mark.subcategory ? `${mark.category} › ${mark.subcategory}` : mark.category);
