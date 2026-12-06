import { compareCategories, compareSubcategories } from "../../shared/category-order";
import { SWATCH_KEYS, type SwatchKey } from "./workspace-form";
import { foldName } from "./unaccent";

export const CATEGORIES_MAX = 200;
export const SUBCATEGORIES_MAX = 100;
export const CATEGORY_NAME_MAX = 50;

export interface SubcategoryNode {
  id: string;
  categoryId: string;
  name: string;
  /** Operations carrying this subcategory. */
  operationCount: number;
}

export interface CategoryNode {
  id: string;
  name: string;
  swatch: string;
  /** Operations of the category, those of its subcategories included. */
  operationCount: number;
  subcategories: SubcategoryNode[];
}

/** What an operation is filed under: both null when it has no category; a subcategory always comes with its category. */
export interface Filing {
  categoryId: string | null;
  subcategoryId: string | null;
}

export const NOT_FILED: Filing = { categoryId: null, subcategoryId: null };

/** What the page shows: the categories in display order and the operations with no category. */
export interface CategoryTree {
  categories: CategoryNode[];
  uncategorizedCount: number;
}

export type NameErrorKey = "category_error_empty" | "category_error_too_long" | "category_error_taken";

/** A name as the server stores it: trimmed, runs of spaces collapsed to one, composed (NFC). */
export const cleanCategoryName = (name: string) => name.trim().replace(/\s+/g, " ").normalize("NFC");

/** Why a name cannot be used among its siblings, or null. `ownId` may keep its own name (case and accents included). */
export function validateCategoryName(name: string, siblings: { id: string; name: string }[], ownId?: string): NameErrorKey | null {
  const clean = cleanCategoryName(name);
  if (clean.length === 0) return "category_error_empty";
  if (clean.length > CATEGORY_NAME_MAX) return "category_error_too_long";
  const wanted = foldName(clean);
  if (siblings.some((s) => s.id !== ownId && foldName(cleanCategoryName(s.name)) === wanted)) return "category_error_taken";
  return null;
}

/** The first swatch of the palette not used yet, else the least used one (the first of the palette on a tie). */
export function nextSwatch(categories: readonly { swatch: string }[]): SwatchKey {
  const used = (key: string) => categories.filter((c) => c.swatch === key).length;
  return SWATCH_KEYS.reduce((best, key) => (used(key) < used(best) ? key : best), SWATCH_KEYS[0]);
}

const sortedCategories = (categories: CategoryNode[]) => [...categories].sort(compareCategories);

/** The tree with a category created or replaced (renamed, recoloured), in display order. */
export function categorySaved(tree: CategoryTree, saved: CategoryNode): CategoryTree {
  const others = tree.categories.filter((c) => c.id !== saved.id);
  return { ...tree, categories: sortedCategories([...others, saved]) };
}

/** The tree without a category: its operations have no category any more. */
export function categoryDeleted(tree: CategoryTree, id: string): CategoryTree {
  const gone = tree.categories.find((c) => c.id === id);
  return {
    categories: tree.categories.filter((c) => c.id !== id),
    uncategorizedCount: tree.uncategorizedCount + (gone?.operationCount ?? 0),
  };
}

const withSubcategories = (tree: CategoryTree, categoryId: string, change: (list: SubcategoryNode[]) => SubcategoryNode[]): CategoryTree => ({
  ...tree,
  categories: tree.categories.map((c) => (c.id === categoryId ? { ...c, subcategories: change(c.subcategories).sort(compareSubcategories) } : c)),
});

/** The tree with a subcategory created or renamed. */
export const subcategorySaved = (tree: CategoryTree, saved: SubcategoryNode): CategoryTree =>
  withSubcategories(tree, saved.categoryId, (list) => [...list.filter((s) => s.id !== saved.id), saved]);

/** The tree without a subcategory: its operations stay in their category. */
export const subcategoryDeleted = (tree: CategoryTree, categoryId: string, id: string): CategoryTree =>
  withSubcategories(tree, categoryId, (list) => list.filter((s) => s.id !== id));

/** The category to select once `deletedId` is gone: the next one, else the previous one, else none. */
export function selectionAfterDelete(categories: { id: string }[], deletedId: string): string | null {
  const index = categories.findIndex((c) => c.id === deletedId);
  return (categories[index + 1] ?? categories[index - 1])?.id ?? null;
}

/** The selected category kept in the address (`?c=<id>`). */
export function parseSelection(search: string): string | null {
  return new URLSearchParams(search).get("c") || null;
}

export const selectionSearch = (id: string | null) => (id ? `?c=${encodeURIComponent(id)}` : "");

export type Level = "category" | "subcategory";

export interface MessagePart {
  key: string;
  params: Record<string, number>;
}

/** The sentences of the deletion dialog, as message keys: what the deletion does to the operations (and the subcategories of a category). */
export function deleteBody(level: Level, operations: number, subcategories: number): MessagePart[] {
  const size = operations === 0 ? "none" : operations === 1 ? "one" : "many";
  const ops: MessagePart = { key: `${level}_delete_${level === "category" ? "ops_" : "body_"}${size}`, params: operations > 1 ? { count: operations } : {} };
  if (level === "subcategory") return [ops];
  const parts = [ops];
  if (subcategories > 0) parts.push({ key: subcategories === 1 ? "category_delete_subs_one" : "category_delete_subs_many", params: subcategories > 1 ? { count: subcategories } : {} });
  if (operations > 0) parts.push({ key: "category_delete_kept", params: {} });
  return parts;
}

/** Message key for an error code of `/api/workspaces/:id/categories`. */
export function categoryErrorKey(code: string, level: Level) {
  switch (code) {
    case "name_taken":
      return "category_error_taken";
    case "invalid_name":
      return "category_error_too_long";
    case "limit_reached":
      return level === "category" ? "category_error_limit" : "subcategory_error_limit";
    case "category_not_found":
    case "subcategory_not_found":
      return "category_error_gone";
    default:
      return "category_error_generic";
  }
}
