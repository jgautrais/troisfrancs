import { compareCategories, compareSubcategories } from "../../shared/category-order";
import { isSwatch, type Swatch } from "../swatches";
import type { CategoryCounts, WorkspaceScope } from "./scoped";
import { pickDefaultSwatch, type Failure, type Outcome } from "./service";

export const CATEGORIES_MAX = 200;
export const SUBCATEGORIES_MAX = 100;
export const CATEGORY_NAME_MAX = 50;

const fail = (error: string, status: Failure["status"]): { ok: false } & Failure => ({ ok: false, error, status });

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

type Input = { name?: unknown; swatch?: unknown; categoryId?: unknown };

/** Trimmed name with its runs of spaces collapsed to one and composed (NFC), or null when it is not a string of 1 to 50 characters. */
export function cleanCategoryName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ").normalize("NFC");
  return name.length >= 1 && name.length <= CATEGORY_NAME_MAX ? name : null;
}

const subNode = (s: { id: string; categoryId: string; name: string }, counts: CategoryCounts): SubcategoryNode => ({
  id: s.id,
  categoryId: s.categoryId,
  name: s.name,
  operationCount: counts.bySubcategory.get(s.id) ?? 0,
});

/** The tree in display order and the operations with no category: three queries (categories, subcategories, one grouped count), whatever the sizes. */
export async function categoryOverview(scope: WorkspaceScope): Promise<{ categories: CategoryNode[]; uncategorizedCount: number }> {
  const [categories, subcategories, counts] = await Promise.all([
    scope.categories.list(),
    scope.subcategories.list(),
    scope.operations.categoryCounts(),
  ]);
  const children = new Map<string, SubcategoryNode[]>();
  for (const s of subcategories) children.set(s.categoryId, [...(children.get(s.categoryId) ?? []), subNode(s, counts)]);
  return {
    categories: categories
      .map((c) => ({
        ...c,
        operationCount: counts.byCategory.get(c.id) ?? 0,
        subcategories: (children.get(c.id) ?? []).sort(compareSubcategories),
      }))
      .sort(compareCategories),
    uncategorizedCount: counts.uncategorized,
  };
}

export async function listCategoryTree(scope: WorkspaceScope): Promise<CategoryNode[]> {
  return (await categoryOverview(scope)).categories;
}

export function createCategory(scope: WorkspaceScope, input: Input): Promise<Outcome<CategoryNode>> {
  const name = cleanCategoryName(input.name);
  if (!name) return Promise.resolve(fail("invalid_name", 400));
  if (input.swatch !== undefined && !isSwatch(input.swatch)) return Promise.resolve(fail("invalid_swatch", 400));
  return scope.locked(async (_a, _o, categories): Promise<Outcome<CategoryNode>> => {
    const existing = await categories.list();
    if (existing.length >= CATEGORIES_MAX) return fail("limit_reached", 409);
    const swatch = (input.swatch as Swatch | undefined) ?? pickDefaultSwatch(existing.map((c) => c.swatch));
    const row = await categories.insert({ name, swatch });
    return row === "name_taken" ? fail("name_taken", 409) : { ok: true, value: { ...row, operationCount: 0, subcategories: [] } };
  });
}

/** Renames and/or recolours a category. */
export function updateCategory(scope: WorkspaceScope, id: string, input: Input): Promise<Outcome<CategoryNode>> {
  const changes: { name?: string; swatch?: string } = {};
  if (input.name !== undefined) {
    const name = cleanCategoryName(input.name);
    if (!name) return Promise.resolve(fail("invalid_name", 400));
    changes.name = name;
  }
  if (input.swatch !== undefined) {
    if (!isSwatch(input.swatch)) return Promise.resolve(fail("invalid_swatch", 400));
    changes.swatch = input.swatch;
  }
  if (Object.keys(changes).length === 0) return Promise.resolve(fail("nothing_to_change", 400));
  return scope.locked(async (_a, operations, categories, subcategories): Promise<Outcome<CategoryNode>> => {
    const row = await categories.update(id, changes);
    if (row === undefined) return fail("category_not_found", 404);
    if (row === "name_taken") return fail("name_taken", 409);
    const counts = await operations.categoryCounts(id);
    const subs = (await subcategories.list(id)).map((s) => subNode(s, counts)).sort(compareSubcategories);
    return { ok: true, value: { ...row, operationCount: counts.byCategory.get(id) ?? 0, subcategories: subs } };
  });
}

/** Deletes a category and its subcategories for good; its operations stay, without category. Answers how many were touched. */
export function deleteCategory(scope: WorkspaceScope, id: string): Promise<Outcome<{ operationCount: number }>> {
  return scope.locked(async (_a, operations, categories): Promise<Outcome<{ operationCount: number }>> => {
    if (!(await categories.get(id))) return fail("category_not_found", 404);
    const { byCategory } = await operations.categoryCounts(id);
    await categories.remove(id);
    return { ok: true, value: { operationCount: byCategory.get(id) ?? 0 } };
  });
}

export function createSubcategory(scope: WorkspaceScope, categoryId: string, input: Input): Promise<Outcome<SubcategoryNode>> {
  const name = cleanCategoryName(input.name);
  if (!name) return Promise.resolve(fail("invalid_name", 400));
  return scope.locked(async (_a, _o, categories, subcategories): Promise<Outcome<SubcategoryNode>> => {
    if (!(await categories.get(categoryId))) return fail("category_not_found", 404);
    if ((await subcategories.list(categoryId)).length >= SUBCATEGORIES_MAX) return fail("limit_reached", 409);
    const row = await subcategories.insert({ categoryId, name });
    if (row === undefined) return fail("category_not_found", 404);
    return row === "name_taken" ? fail("name_taken", 409) : { ok: true, value: { ...row, operationCount: 0 } };
  });
}

/** Renames a subcategory; it never changes category. */
export function updateSubcategory(scope: WorkspaceScope, categoryId: string, id: string, input: Input): Promise<Outcome<SubcategoryNode>> {
  if (input.categoryId !== undefined) return Promise.resolve(fail("category_locked", 400));
  const name = cleanCategoryName(input.name);
  if (!name) return Promise.resolve(fail("invalid_name", 400));
  return scope.locked(async (_a, operations, _c, subcategories): Promise<Outcome<SubcategoryNode>> => {
    const current = await subcategories.get(id);
    if (!current || current.categoryId !== categoryId) return fail("subcategory_not_found", 404);
    const row = await subcategories.update(id, { name });
    if (row === undefined) return fail("subcategory_not_found", 404);
    if (row === "name_taken") return fail("name_taken", 409);
    return { ok: true, value: subNode(row, await operations.categoryCounts(categoryId)) };
  });
}

/** Deletes a subcategory for good; its operations stay in their category. Answers how many were touched. */
export function deleteSubcategory(scope: WorkspaceScope, categoryId: string, id: string): Promise<Outcome<{ operationCount: number }>> {
  return scope.locked(async (_a, operations, _c, subcategories): Promise<Outcome<{ operationCount: number }>> => {
    const current = await subcategories.get(id);
    if (!current || current.categoryId !== categoryId) return fail("subcategory_not_found", 404);
    const { bySubcategory } = await operations.categoryCounts(categoryId);
    await subcategories.remove(id);
    return { ok: true, value: { operationCount: bySubcategory.get(id) ?? 0 } };
  });
}
