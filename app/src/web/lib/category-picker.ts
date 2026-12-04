/**
 * Pure logic of the category selector of the operation dialog (DESIGN.md, "Category selector"): the search over both
 * levels, the rows of the panel, the creation rows, the choice and what Backspace removes. The component only draws it.
 */
import { SWATCHES } from "../../server/swatches";
import type { CategoryNode, Filing, SubcategoryNode } from "./categories";
import { NOT_FILED } from "./categories";

export const NAME_MAX = 50;
export const CATEGORIES_MAX = 200;
export const SUBCATEGORIES_MAX = 100;
export const RECENT_MAX = 3;

/** Lower case, accents removed: the form two names are compared in. */
export const fold = (text: string): string => foldWithMap(text).folded;

/** The folded text, and for each of its UTF-16 units the span of the original it comes from (to highlight a match). */
function foldWithMap(text: string): { folded: string; spans: [number, number][] } {
  let folded = "";
  const spans: [number, number][] = [];
  let at = 0;
  for (const char of text) {
    const piece = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (let i = 0; i < piece.length; i++) spans.push([at, at + char.length]);
    folded += piece;
    at += char.length;
  }
  return { folded, spans };
}

export interface Segment {
  text: string;
  match: boolean;
}

/** The name cut in pieces around the first occurrence of `query` (case and accents ignored); one piece when none. */
export function highlight(name: string, query: string): Segment[] {
  const needle = fold(query.trim());
  if (!needle) return [{ text: name, match: false }];
  const { folded, spans } = foldWithMap(name);
  const at = folded.indexOf(needle);
  if (at === -1) return [{ text: name, match: false }];
  const start = spans[at][0];
  const end = spans[at + needle.length - 1][1];
  return [
    { text: name.slice(0, start), match: false },
    { text: name.slice(start, end), match: true },
    { text: name.slice(end), match: false },
  ].filter((s) => s.text !== "");
}

const SEPARATOR = "›";

/** `{ parent, term }`: "santé › o" searches "o" among the subcategories of the category named "santé". */
export function parseQuery(query: string): { parent: string | null; term: string } {
  const at = query.indexOf(SEPARATOR);
  if (at === -1) return { parent: null, term: query.trim() };
  return { parent: query.slice(0, at).trim(), term: query.slice(at + 1).trim() };
}

export type PanelRow =
  | { kind: "category"; category: CategoryNode }
  | { kind: "subcategory"; category: CategoryNode; subcategory: SubcategoryNode }
  /** "Create “X”": a category, in the next free swatch. */
  | { kind: "create-category"; name: string; swatch: string }
  /** "Create “X” under Y". */
  | { kind: "create-subcategory"; name: string; category: CategoryNode }
  /** "Create “Y › X”": the new category Y, then its subcategory X (the query "Y › X" when Y does not exist). */
  | { kind: "create-path"; category: string; name: string; swatch: string }
  /** Mobile sheet only: the way to clear the choice. */
  | { kind: "clear" }
  | { kind: "error"; code: "name_too_long" | "limit_categories" | "limit_subcategories" };

export type GroupId = "create" | "chosen" | "recent" | "all" | "results" | "clear";

export interface PanelGroup {
  id: GroupId;
  /** The category name for the group of the chosen category; the others are named by their id. */
  title?: string;
  rows: PanelRow[];
}

export interface Panel {
  groups: PanelGroup[];
  /** Shown under the rows: nothing matches the query, or the workspace has no category at all. */
  note: "no-results" | "no-categories" | null;
}

/** The first swatch no category uses, else the least used (the first of the palette on a tie). */
export function nextSwatch(tree: readonly CategoryNode[]): string {
  const uses = new Map<string, number>(SWATCHES.map((s) => [s, 0]));
  for (const c of tree) if (uses.has(c.swatch)) uses.set(c.swatch, uses.get(c.swatch)! + 1);
  let best: string = SWATCHES[0];
  for (const s of SWATCHES) if (uses.get(s)! < uses.get(best)!) best = s;
  return best;
}

const sameName = (a: string, b: string) => fold(a) === fold(b);

/** The creation rows (or the error replacing them) for what is typed and what is chosen. Never for an existing name. */
export function createRows(tree: readonly CategoryNode[], query: string, chosen: Filing): PanelRow[] {
  const { parent, term } = parseQuery(query);
  let categoryName: string;
  let subName: string | null = null;
  let under: CategoryNode | undefined;
  if (parent === null) {
    if (!term) return [];
    categoryName = term;
    under = chosen.categoryId ? tree.find((c) => c.id === chosen.categoryId) : undefined;
    // With a category chosen, a new name is a subcategory of it, unless it is a name of that category or of its subcategories.
    if (under && !sameName(term, under.name) && !under.subcategories.some((s) => sameName(s.name, term))) subName = term;
  } else {
    if (!term || !parent) return [];
    const named = tree.find((c) => sameName(c.name, parent));
    if (!named) {
      // Neither level exists: one row creates both, so the subcategory typed is not lost.
      if (parent.length > NAME_MAX || term.length > NAME_MAX) return [{ kind: "error", code: "name_too_long" }];
      if (tree.length >= CATEGORIES_MAX) return [{ kind: "error", code: "limit_categories" }];
      return [{ kind: "create-path", category: parent, name: term, swatch: nextSwatch(tree) }];
    }
    categoryName = named.name;
    under = named;
    if (!named.subcategories.some((s) => sameName(s.name, term))) subName = term;
  }
  const rows: PanelRow[] = [];
  if (subName !== null && under) {
    if (subName.length > NAME_MAX) return [{ kind: "error", code: "name_too_long" }];
    rows.push(under.subcategories.length >= SUBCATEGORIES_MAX ? { kind: "error", code: "limit_subcategories" } : { kind: "create-subcategory", name: subName, category: under });
  }
  const categoryExists = tree.some((c) => sameName(c.name, categoryName));
  // A plain name is offered as a category when it is not one yet ("Y › X" never gets here with a missing Y).
  if (!categoryExists) {
    if (categoryName.length > NAME_MAX) return [{ kind: "error", code: "name_too_long" }];
    rows.push(tree.length >= CATEGORIES_MAX ? { kind: "error", code: "limit_categories" } : { kind: "create-category", name: categoryName, swatch: nextSwatch(tree) });
  }
  return rows;
}

/** Categories and subcategories matching the query, flat, in display order; a matching category brings its subcategories. */
export function searchRows(tree: readonly CategoryNode[], query: string): PanelRow[] {
  const { parent, term } = parseQuery(query);
  const needle = fold(term);
  const rows: PanelRow[] = [];
  if (parent !== null) {
    const wanted = fold(parent);
    const parents = tree.filter((c) => fold(c.name) === wanted);
    for (const category of parents.length ? parents : tree.filter((c) => fold(c.name).includes(wanted))) {
      for (const subcategory of category.subcategories) if (fold(subcategory.name).includes(needle)) rows.push({ kind: "subcategory", category, subcategory });
    }
    return rows;
  }
  for (const category of tree) {
    const own = fold(category.name).includes(needle);
    if (own) rows.push({ kind: "category", category });
    for (const subcategory of category.subcategories) if (own || fold(subcategory.name).includes(needle)) rows.push({ kind: "subcategory", category, subcategory });
  }
  return rows;
}

/** The last pairs used on operations (rows newest first), without the current choice nor what no longer exists. */
export function recentFilings(rows: readonly Filing[], tree: readonly CategoryNode[], current: Filing, limit = RECENT_MAX): Filing[] {
  const seen = new Set<string>();
  const out: Filing[] = [];
  const key = (f: Filing) => `${f.categoryId}/${f.subcategoryId ?? ""}`;
  seen.add(key(current));
  for (const row of rows) {
    if (out.length >= limit) break;
    if (!row.categoryId) continue;
    const category = tree.find((c) => c.id === row.categoryId);
    if (!category || (row.subcategoryId && !category.subcategories.some((s) => s.id === row.subcategoryId))) continue;
    const filing = { categoryId: row.categoryId, subcategoryId: row.subcategoryId ?? null };
    if (seen.has(key(filing))) continue;
    seen.add(key(filing));
    out.push(filing);
  }
  return out;
}

/** The row standing for an existing filing. */
export function rowOf(tree: readonly CategoryNode[], filing: Filing): PanelRow | null {
  const category = tree.find((c) => c.id === filing.categoryId);
  if (!category) return null;
  if (!filing.subcategoryId) return { kind: "category", category };
  const subcategory = category.subcategories.find((s) => s.id === filing.subcategoryId);
  return subcategory ? { kind: "subcategory", category, subcategory } : { kind: "category", category };
}

/** What the panel lists: with a query, creation first then matches; without, the chosen category, the recent pairs, all. */
export function buildPanel(tree: readonly CategoryNode[], query: string, chosen: Filing, recent: readonly Filing[], sheet = false): Panel {
  const groups: PanelGroup[] = [];
  const typed = query.trim() !== "";
  if (sheet && chosen.categoryId) groups.push({ id: "clear", rows: [{ kind: "clear" }] });
  if (typed) {
    const create = createRows(tree, query, chosen);
    if (create.length) groups.push({ id: "create", rows: create });
    const found = searchRows(tree, query);
    if (found.length) groups.push({ id: "results", rows: found });
    return { groups, note: found.length === 0 ? "no-results" : null };
  }
  if (tree.length === 0) return { groups, note: "no-categories" };
  const current = tree.find((c) => c.id === chosen.categoryId);
  if (current) {
    const rows: PanelRow[] = current.subcategories.map((subcategory) => ({ kind: "subcategory", category: current, subcategory }));
    if (chosen.subcategoryId) rows.unshift({ kind: "category", category: current });
    if (rows.length) groups.push({ id: "chosen", title: current.name, rows });
  }
  const recentRows = recent.map((f) => rowOf(tree, f)).filter((r): r is PanelRow => r !== null);
  if (recentRows.length) groups.push({ id: "recent", rows: recentRows });
  groups.push({ id: "all", rows: tree.map((category) => ({ kind: "category", category }) as PanelRow) });
  return { groups, note: null };
}

/** The rows the arrow keys walk through, in order (an error row is not a choice). */
export const choosableRows = (panel: Panel): PanelRow[] => panel.groups.flatMap((g) => g.rows).filter((r) => r.kind !== "error");

/** A stable identity of a row, for `aria-activedescendant` and the selected mark. */
export function rowKey(row: PanelRow): string {
  switch (row.kind) {
    case "category":
      return `c:${row.category.id}`;
    case "subcategory":
      return `s:${row.subcategory.id}`;
    case "create-category":
      return "new-category";
    case "create-subcategory":
      return "new-subcategory";
    case "create-path":
      return "new-path";
    case "clear":
      return "clear";
    case "error":
      return `error:${row.code}`;
  }
}

/** The filing a category or subcategory row stands for (a subcategory brings its category). */
export function filingOf(row: PanelRow): Filing | null {
  if (row.kind === "category") return { categoryId: row.category.id, subcategoryId: null };
  if (row.kind === "subcategory") return { categoryId: row.category.id, subcategoryId: row.subcategory.id };
  if (row.kind === "clear") return NOT_FILED;
  return null;
}

/** Whether a row is the current choice (the tick). */
export const isChosen = (row: PanelRow, chosen: Filing): boolean => {
  const filing = filingOf(row);
  return !!filing && !!chosen.categoryId && filing.categoryId === chosen.categoryId && filing.subcategoryId === chosen.subcategoryId;
};

/** Backspace in the empty field: the subcategory first, then the category. */
export const backspace = (chosen: Filing): Filing => (chosen.subcategoryId ? { categoryId: chosen.categoryId, subcategoryId: null } : NOT_FILED);

/** The filing against the tree: a category or subcategory that is gone is dropped (the tree was reloaded). */
export function reconcileFiling(chosen: Filing, tree: readonly CategoryNode[]): Filing {
  const category = tree.find((c) => c.id === chosen.categoryId);
  if (!category) return NOT_FILED;
  if (chosen.subcategoryId && !category.subcategories.some((s) => s.id === chosen.subcategoryId)) return { categoryId: category.id, subcategoryId: null };
  return chosen;
}

/** The mark of a filing: parent name and subcategory name (null when none), or null when not filed or gone. */
export function markOf(tree: readonly CategoryNode[], chosen: Filing): { category: CategoryNode; subcategory: SubcategoryNode | null } | null {
  const category = tree.find((c) => c.id === chosen.categoryId);
  if (!category) return null;
  return { category, subcategory: category.subcategories.find((s) => s.id === chosen.subcategoryId) ?? null };
}
