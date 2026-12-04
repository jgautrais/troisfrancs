import { workspaceCall } from "./api";

export interface SubcategoryNode {
  id: string;
  categoryId: string;
  name: string;
  operationCount: number;
}

export interface CategoryNode {
  id: string;
  name: string;
  swatch: string;
  operationCount: number;
  subcategories: SubcategoryNode[];
}

/** What an operation is filed under: both null when it has no category; a subcategory always comes with its category. */
export interface Filing {
  categoryId: string | null;
  subcategoryId: string | null;
}

export const NOT_FILED: Filing = { categoryId: null, subcategoryId: null };

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/categories`;

/** The category tree in display order, null when the request fails. */
export async function fetchCategories(workspaceId: string): Promise<CategoryNode[] | null> {
  const out = await workspaceCall(base(workspaceId), "GET");
  return out.ok ? out.body.categories : null;
}

/** Each call returns the created node, or the error code of the server ("network" when unreachable). */
export async function createCategory(workspaceId: string, input: { name: string; swatch: string }): Promise<{ category: CategoryNode } | { code: string }> {
  const out = await workspaceCall(base(workspaceId), "POST", input);
  return out.ok ? { category: out.body } : { code: out.code };
}

export async function createSubcategory(workspaceId: string, categoryId: string, name: string): Promise<{ subcategory: SubcategoryNode } | { code: string }> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(categoryId)}/subcategories`, "POST", { name });
  return out.ok ? { subcategory: out.body } : { code: out.code };
}
