import { and, asc, count, eq, or, sql } from "drizzle-orm";
import { category, subcategory, workspace } from "../../db/schema";
import { generateId } from "../../ids";
import { type Handle, guardedWrite, nameOrder } from "./shared";

export interface CategoryView {
  id: string;
  name: string;
  /** Swatch key, never a colour value. */
  swatch: string;
}

export interface CategoryInput {
  name: string;
  swatch: string;
}

/** Queries on the categories of one workspace. */
export interface CategoryQueries {
  /** Name order, regardless of case and accents. */
  list(): Promise<CategoryView[]>;
  get(id: string): Promise<CategoryView | undefined>;
  count(): Promise<number>;
  /** `"name_taken"` when the name (case and accents ignored) is already used in the workspace. */
  insert(input: CategoryInput): Promise<CategoryView | "name_taken">;
  update(id: string, changes: Partial<CategoryInput>): Promise<CategoryView | "name_taken" | undefined>;
  /** Deletes the category and its subcategories; its operations stay, without category nor subcategory. */
  remove(id: string): Promise<boolean>;
}

export interface SubcategoryView {
  id: string;
  categoryId: string;
  name: string;
}

export interface SubcategoryInput {
  categoryId: string;
  name: string;
}

/** Queries on the subcategories of one workspace. A `categoryId` of another workspace is as unknown as a missing one. */
export interface SubcategoryQueries {
  /** The subcategories of one category, or of the whole workspace; name order, regardless of case and accents. */
  list(categoryId?: string): Promise<SubcategoryView[]>;
  get(id: string): Promise<SubcategoryView | undefined>;
  count(): Promise<number>;
  /** `undefined` when the category is not in this workspace; `"name_taken"` when the name is used in the category. */
  insert(input: SubcategoryInput): Promise<SubcategoryView | "name_taken" | undefined>;
  /** A subcategory keeps its category: only the name changes. */
  update(id: string, changes: { name: string }): Promise<SubcategoryView | "name_taken" | undefined>;
  /** Its operations keep their category and lose the subcategory. */
  remove(id: string): Promise<boolean>;
}

const categoryColumns = { id: category.id, name: category.name, swatch: category.swatch };

export function categoryQueries(db: Handle, workspaceId: string): CategoryQueries {
  const mine = (id?: string) => (id === undefined ? eq(category.workspaceId, workspaceId) : and(eq(category.workspaceId, workspaceId), eq(category.id, id)));
  return {
    list: () => db.select(categoryColumns).from(category).where(mine()).orderBy(nameOrder(category.name), asc(category.id)),
    get: async (id) => (await db.select(categoryColumns).from(category).where(mine(id)))[0],
    count: async () => (await db.select({ n: count() }).from(category).where(mine()))[0].n,
    insert: (input) =>
      guardedWrite(db, async (handle) => {
        const [row] = await handle
          .insert(category)
          .values({ id: generateId(), workspaceId, ...input, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
          .returning(categoryColumns);
        return row;
      }),
    update: (id, changes) =>
      guardedWrite(db, async (handle) => {
        const [row] = await handle.update(category).set({ ...changes, updatedAt: new Date() }).where(mine(id)).returning(categoryColumns);
        return row;
      }),
    remove: async (id) => (await db.delete(category).where(mine(id)).returning({ id: category.id })).length > 0,
  };
}

const subcategoryColumns = { id: subcategory.id, categoryId: subcategory.categoryId, name: subcategory.name };

export function subcategoryQueries(db: Handle, workspaceId: string): SubcategoryQueries {
  const mine = (id?: string) =>
    id === undefined ? eq(subcategory.workspaceId, workspaceId) : and(eq(subcategory.workspaceId, workspaceId), eq(subcategory.id, id));
  return {
    list: (categoryId) =>
      db
        .select(subcategoryColumns)
        .from(subcategory)
        .where(categoryId === undefined ? mine() : and(mine(), eq(subcategory.categoryId, categoryId)))
        .orderBy(nameOrder(subcategory.name), asc(subcategory.id)),
    get: async (id) => (await db.select(subcategoryColumns).from(subcategory).where(mine(id)))[0],
    count: async () => (await db.select({ n: count() }).from(subcategory).where(mine()))[0].n,
    insert: async (input) => {
      const owner = await db
        .select({ id: category.id })
        .from(category)
        .where(and(eq(category.workspaceId, workspaceId), eq(category.id, input.categoryId)));
      if (owner.length === 0) return undefined;
      return guardedWrite(db, async (handle) => {
        const [row] = await handle
          .insert(subcategory)
          .values({ id: generateId(), workspaceId, ...input, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
          .returning(subcategoryColumns);
        return row;
      });
    },
    update: (id, changes) =>
      guardedWrite(db, async (handle) => {
        const [row] = await handle.update(subcategory).set({ name: changes.name, updatedAt: new Date() }).where(mine(id)).returning(subcategoryColumns);
        return row;
      }),
    remove: async (id) => (await db.delete(subcategory).where(mine(id)).returning({ id: subcategory.id })).length > 0,
  };
}
