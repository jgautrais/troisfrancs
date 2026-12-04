import { workspaceCall } from "./api";
import type { CategoryNode, CategoryTree, SubcategoryNode } from "./category-manage";

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/categories`;
const one = (workspaceId: string, categoryId: string) => `${base(workspaceId)}/${encodeURIComponent(categoryId)}`;
const sub = (workspaceId: string, categoryId: string, id: string) => `${one(workspaceId, categoryId)}/subcategories/${encodeURIComponent(id)}`;

/** Each call returns the result, or the error code of the server ("network" when unreachable). */
export type Outcome<T> = { value: T } | { code: string };

/** The categories of a workspace in display order, null when the request fails. */
export async function fetchCategories(workspaceId: string): Promise<CategoryTree | null> {
  const out = await workspaceCall(base(workspaceId), "GET");
  return out.ok ? { categories: out.body.categories, uncategorizedCount: out.body.uncategorizedCount ?? 0 } : null;
}

export async function createCategory(workspaceId: string, input: { name: string; swatch?: string }): Promise<Outcome<CategoryNode>> {
  const out = await workspaceCall(base(workspaceId), "POST", input);
  return out.ok ? { value: out.body } : { code: out.code };
}

export async function updateCategory(workspaceId: string, id: string, changes: { name?: string; swatch?: string }): Promise<Outcome<CategoryNode>> {
  const out = await workspaceCall(one(workspaceId, id), "PATCH", changes);
  return out.ok ? { value: out.body } : { code: out.code };
}

/** Null on success, else the error code. */
export async function deleteCategory(workspaceId: string, id: string): Promise<string | null> {
  const out = await workspaceCall(one(workspaceId, id), "DELETE");
  return out.ok ? null : out.code;
}

export async function createSubcategory(workspaceId: string, categoryId: string, name: string): Promise<Outcome<SubcategoryNode>> {
  const out = await workspaceCall(`${one(workspaceId, categoryId)}/subcategories`, "POST", { name });
  return out.ok ? { value: out.body } : { code: out.code };
}

export async function updateSubcategory(workspaceId: string, categoryId: string, id: string, name: string): Promise<Outcome<SubcategoryNode>> {
  const out = await workspaceCall(sub(workspaceId, categoryId, id), "PATCH", { name });
  return out.ok ? { value: out.body } : { code: out.code };
}

export async function deleteSubcategory(workspaceId: string, categoryId: string, id: string): Promise<string | null> {
  const out = await workspaceCall(sub(workspaceId, categoryId, id), "DELETE");
  return out.ok ? null : out.code;
}
