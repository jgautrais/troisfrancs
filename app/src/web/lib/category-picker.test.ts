import { describe, expect, test } from "bun:test";
import type { CategoryNode, Filing } from "./category-manage";
import {
  backspace,
  buildPanel,
  choosableRows,
  createRows,
  filingOf,
  fold,
  highlight,
  isChosen,
  markOf,
  parseQuery,
  recentFilings,
  reconcileFiling,
  rowKey,
  searchRows,
  type PanelRow,
} from "./category-picker";

const sub = (categoryId: string, id: string, name: string) => ({ id, categoryId, name, operationCount: 0 });
const tree: CategoryNode[] = [
  { id: "cSante", name: "Santé", swatch: "blue", operationCount: 0, subcategories: [sub("cSante", "sPharma", "Pharmacie"), sub("cSante", "sOsteo", "Ostéopathe")] },
  { id: "cMaison", name: "Maison", swatch: "teal", operationCount: 0, subcategories: [sub("cMaison", "sLoyer", "Loyer")] },
  { id: "cEcole", name: "École", swatch: "ochre", operationCount: 0, subcategories: [] },
];
const none: Filing = { categoryId: null, subcategoryId: null };
const sante: Filing = { categoryId: "cSante", subcategoryId: null };
const names = (rows: PanelRow[]) =>
  rows.map((r) => (r.kind === "category" ? r.category.name : r.kind === "subcategory" ? `${r.category.name} › ${r.subcategory.name}` : r.kind === "create-category" ? `+${r.name}` : r.kind === "create-subcategory" ? `+${r.name} sous ${r.category.name}` : r.kind));

describe("folding", () => {
  test("case and accents are ignored", () => {
    expect(fold("ÉCOLE Ostéo")).toBe("ecole osteo");
    expect(fold("Çà et là")).toBe("ca et la");
  });

  test("the fold is the database's: ø is o, ß is ss, œ is oe, a curly apostrophe is straight", () => {
    expect(fold("Bjørn")).toBe("bjorn");
    expect(fold("Straße")).toBe("strasse");
    expect(fold("Œuvre")).toBe("oeuvre");
    expect(fold("L’épicerie")).toBe("l'epicerie");
  });

  test("a match is cut on the original text even when it is not composed (NFD)", () => {
    expect(highlight("Cafe\u0301 Ole\u0301", "ole")).toEqual([{ text: "Cafe\u0301 ", match: false }, { text: "Ole\u0301", match: true }]);
  });

  test("a match on a character that folds to several is highlighted whole", () => {
    expect(highlight("Straße", "strass")).toEqual([{ text: "Straß", match: true }, { text: "e", match: false }]);
    expect(highlight("Bjørn", "bjor")).toEqual([{ text: "Bjør", match: true }, { text: "n", match: false }]);
  });

  test("a match is highlighted on the original text, accents kept", () => {
    expect(highlight("Ostéopathe", "oste")).toEqual([{ text: "Osté", match: true }, { text: "opathe", match: false }]);
    expect(highlight("École", "COL")).toEqual([{ text: "É", match: false }, { text: "col", match: true }, { text: "e", match: false }]);
    expect(highlight("Maison", "xyz")).toEqual([{ text: "Maison", match: false }]);
    expect(highlight("Maison", "  ")).toEqual([{ text: "Maison", match: false }]);
  });

  test("an emoji before the match does not shift the highlight", () => {
    expect(highlight("🍕 Pizza", "pizza")).toEqual([{ text: "🍕 ", match: false }, { text: "Pizza", match: true }]);
    expect(highlight("🍕🍕 Épicerie", "épi")).toEqual([{ text: "🍕🍕 ", match: false }, { text: "Épi", match: true }, { text: "cerie", match: false }]);
    expect(highlight("Pizza 🍕", "🍕")).toEqual([{ text: "Pizza ", match: false }, { text: "🍕", match: true }]);
  });
});

describe("parseQuery", () => {
  test("a separator splits a parent and a term", () => {
    expect(parseQuery("santé › o")).toEqual({ parent: "santé", term: "o" });
    expect(parseQuery("Santé›o")).toEqual({ parent: "Santé", term: "o" });
    expect(parseQuery("  pharm ")).toEqual({ parent: null, term: "pharm" });
  });

  test("only › separates: a name may hold > or /", () => {
    expect(parseQuery("Eau/Gaz")).toEqual({ parent: null, term: "Eau/Gaz" });
    expect(parseQuery("Enfants > 3 ans")).toEqual({ parent: null, term: "Enfants > 3 ans" });
    expect(parseQuery("Maison › Eau/Gaz")).toEqual({ parent: "Maison", term: "Eau/Gaz" });
  });
});

describe("searchRows", () => {
  test("pharm finds the subcategory in its flat form", () => {
    expect(names(searchRows(tree, "pharm"))).toEqual(["Santé › Pharmacie"]);
  });

  test("a category matches as itself and for its subcategories", () => {
    expect(names(searchRows(tree, "sante"))).toEqual(["Santé", "Santé › Pharmacie", "Santé › Ostéopathe"]);
  });

  test("accents and case do not matter, in both directions", () => {
    expect(names(searchRows(tree, "ECOLE"))).toEqual(["École"]);
    expect(names(searchRows(tree, "osteo"))).toEqual(["Santé › Ostéopathe"]);
    expect(names(searchRows(tree, "école"))).toEqual(["École"]);
  });

  test("the display order of the tree is kept", () => {
    expect(names(searchRows(tree, "o"))).toEqual(["Santé › Ostéopathe", "Maison", "Maison › Loyer", "École"]);
  });

  test("a separator searches the subcategories of the category named before it", () => {
    expect(names(searchRows(tree, "santé › o"))).toEqual(["Santé › Ostéopathe"]);
    expect(names(searchRows(tree, "san › "))).toEqual(["Santé › Pharmacie", "Santé › Ostéopathe"]);
    expect(names(searchRows(tree, "inconnue › o"))).toEqual([]);
  });
});

describe("createRows", () => {
  test("a name that exists is never offered, accents and case included", () => {
    expect(createRows(tree, "sante", none)).toEqual([]);
    expect(createRows(tree, "ÉCOLE", none)).toEqual([]);
    expect(createRows(tree, "  Maison ", none)).toEqual([]);
  });

  test("an unknown name creates a category in the next free swatch", () => {
    expect(createRows(tree, " Loisirs ", none)).toEqual([{ kind: "create-category", name: "Loisirs", swatch: "plum" }]);
  });

  test("with a category chosen, the subcategory is first and the category follows", () => {
    expect(names(createRows(tree, "Dentiste", sante))).toEqual(["+Dentiste sous Santé", "+Dentiste"]);
  });

  test("with a category chosen, a name of that category or of its subcategories is not offered; another category's name is a subcategory only", () => {
    expect(createRows(tree, "pharmacie", sante)).toEqual([{ kind: "create-category", name: "pharmacie", swatch: "plum" }]);
    expect(createRows(tree, "santé", sante)).toEqual([]);
    expect(names(createRows(tree, "Loyer", sante))).toEqual(["+Loyer sous Santé", "+Loyer"]);
    expect(names(createRows(tree, "maison", sante))).toEqual(["+maison sous Santé"]);
  });

  test("Y › X creates the subcategory under an existing Y, whatever the chosen category", () => {
    expect(names(createRows(tree, "santé › Dentiste", none))).toEqual(["+Dentiste sous Santé"]);
    expect(names(createRows(tree, "SANTE › Dentiste", { categoryId: "cMaison", subcategoryId: null }))).toEqual(["+Dentiste sous Santé"]);
    expect(createRows(tree, "santé › pharmacie", none)).toEqual([]);
  });

  test("Y › X with an unknown Y offers both levels in one row, and keeps X", () => {
    expect(createRows(tree, "Loisirs › Cinéma", none)).toEqual([{ kind: "create-path", category: "Loisirs", name: "Cinéma", swatch: "plum" }]);
    expect(createRows(tree, "Loisirs › Cinéma", sante)).toEqual([{ kind: "create-path", category: "Loisirs", name: "Cinéma", swatch: "plum" }]);
    expect(createRows(tree, "Eau/Gaz", none)).toEqual([{ kind: "create-category", name: "Eau/Gaz", swatch: "plum" }]);
  });

  test("Y › X with an unknown Y checks both names and the category limit", () => {
    expect(createRows(tree, `${"x".repeat(51)} › a`, none)).toEqual([{ kind: "error", code: "name_too_long" }]);
    expect(createRows(tree, `a › ${"x".repeat(51)}`, none)).toEqual([{ kind: "error", code: "name_too_long" }]);
    const full = Array.from({ length: 200 }, (_, i): CategoryNode => ({ id: `c${i}`, name: `Cat ${i}`, swatch: "blue", operationCount: 0, subcategories: [] }));
    expect(createRows(full, "Nouvelle › a", none)).toEqual([{ kind: "error", code: "limit_categories" }]);
  });

  test("nothing to create for an empty side", () => {
    expect(createRows(tree, "", none)).toEqual([]);
    expect(createRows(tree, "   ", sante)).toEqual([]);
    expect(createRows(tree, "santé ›", none)).toEqual([]);
    expect(createRows(tree, "› x", none)).toEqual([]);
  });

  test("a name over 50 characters is an error, not a row", () => {
    expect(createRows(tree, "x".repeat(51), none)).toEqual([{ kind: "error", code: "name_too_long" }]);
    expect(createRows(tree, "x".repeat(50), none)).toHaveLength(1);
    expect(createRows(tree, "x".repeat(51), sante)).toEqual([{ kind: "error", code: "name_too_long" }]);
  });

  test("at the limits the row is replaced by a message", () => {
    const full = Array.from({ length: 200 }, (_, i): CategoryNode => ({ id: `c${i}`, name: `Cat ${i}`, swatch: "blue", operationCount: 0, subcategories: [] }));
    expect(createRows(full, "Nouvelle", none)).toEqual([{ kind: "error", code: "limit_categories" }]);
    const crowded: CategoryNode[] = [{ id: "c", name: "Big", swatch: "blue", operationCount: 0, subcategories: Array.from({ length: 100 }, (_, i) => sub("c", `s${i}`, `Sub ${i}`)) }];
    expect(createRows(crowded, "Autre", { categoryId: "c", subcategoryId: null })).toEqual([
      { kind: "error", code: "limit_subcategories" },
      { kind: "create-category", name: "Autre", swatch: "teal" },
    ]);
  });
});

describe("recentFilings", () => {
  const rows: Filing[] = [
    { categoryId: null, subcategoryId: null },
    { categoryId: "cMaison", subcategoryId: "sLoyer" },
    { categoryId: "cMaison", subcategoryId: "sLoyer" },
    { categoryId: "cSante", subcategoryId: null },
    { categoryId: "gone", subcategoryId: null },
    { categoryId: "cSante", subcategoryId: "sGone" },
    { categoryId: "cEcole", subcategoryId: null },
    { categoryId: "cSante", subcategoryId: "sPharma" },
  ];

  test("distinct pairs, newest first, at most three, without gone ids nor the current choice", () => {
    expect(recentFilings(rows, tree, none)).toEqual([
      { categoryId: "cMaison", subcategoryId: "sLoyer" },
      { categoryId: "cSante", subcategoryId: null },
      { categoryId: "cEcole", subcategoryId: null },
    ]);
    expect(recentFilings(rows, tree, { categoryId: "cMaison", subcategoryId: "sLoyer" })[0]).toEqual({ categoryId: "cSante", subcategoryId: null });
  });
});

describe("buildPanel", () => {
  const groupsOf = (panel: ReturnType<typeof buildPanel>) => panel.groups.map((g) => `${g.id}${g.title ? "(" + g.title + ")" : ""}: ${names(g.rows).join(", ")}`);

  test("no query, nothing chosen: recent then all categories", () => {
    const panel = buildPanel(tree, "", none, [{ categoryId: "cMaison", subcategoryId: "sLoyer" }]);
    expect(groupsOf(panel)).toEqual(["recent: Maison › Loyer", "all: Santé, Maison, École"]);
  });

  test("a category chosen: its subcategories first, with the category row when a subcategory is chosen", () => {
    expect(groupsOf(buildPanel(tree, "", sante, []))[0]).toBe("chosen(Santé): Santé › Pharmacie, Santé › Ostéopathe");
    expect(groupsOf(buildPanel(tree, "", { categoryId: "cSante", subcategoryId: "sOsteo" }, []))[0]).toBe("chosen(Santé): Santé, Santé › Pharmacie, Santé › Ostéopathe");
  });

  test("a query: the creation rows are pinned above the matches", () => {
    const panel = buildPanel(tree, "mai", none, []);
    expect(groupsOf(panel)).toEqual(["create: +mai", "results: Maison, Maison › Loyer"]);
    expect(groupsOf(buildPanel(tree, "maison", none, []))).toEqual(["results: Maison, Maison › Loyer"]);
    expect(groupsOf(buildPanel(tree, "xyz", none, []))).toEqual(["create: +xyz"]);
    expect(buildPanel(tree, "xyz", none, []).note).toBe("no-results");
    expect(buildPanel(tree, "mai", none, []).note).toBeNull();
    expect(groupsOf(buildPanel(tree, "ma", sante, []))[0]).toBe("create: +ma sous Santé, +ma");
  });

  test("no category at all", () => {
    expect(buildPanel([], "", none, []).note).toBe("no-categories");
    expect(groupsOf(buildPanel([], "Loisirs", none, []))).toEqual(["create: +Loisirs"]);
  });

  test("the sheet starts with the way to clear, only when something is chosen", () => {
    expect(groupsOf(buildPanel(tree, "", sante, [], true))[0]).toBe("clear: clear");
    expect(groupsOf(buildPanel(tree, "", none, [], true))[0]).not.toBe("clear: clear");
  });

  test("the keyboard walks the choosable rows, never an error row", () => {
    const panel = buildPanel(tree, "x".repeat(51), none, []);
    expect(choosableRows(panel)).toEqual([]);
    expect(choosableRows(buildPanel(tree, "", none, [])).length).toBe(3);
  });
});

describe("the choice", () => {
  const row = (name: string) => searchRows(tree, name)[0];

  test("a subcategory fills the category, a category empties the subcategory", () => {
    expect(filingOf(searchRows(tree, "pharm")[0])).toEqual({ categoryId: "cSante", subcategoryId: "sPharma" });
    expect(filingOf(row("maison"))).toEqual({ categoryId: "cMaison", subcategoryId: null });
  });

  test("a creation row is not a filing", () => {
    expect(filingOf({ kind: "create-category", name: "x", swatch: "blue" })).toBeNull();
  });

  test("the chosen row carries the tick", () => {
    expect(isChosen(row("maison"), { categoryId: "cMaison", subcategoryId: null })).toBe(true);
    expect(isChosen(row("maison"), { categoryId: "cMaison", subcategoryId: "sLoyer" })).toBe(false);
    expect(isChosen(row("maison"), none)).toBe(false);
  });

  test("Backspace removes the subcategory, then the category", () => {
    const both = { categoryId: "cSante", subcategoryId: "sPharma" };
    expect(backspace(both)).toEqual(sante);
    expect(backspace(sante)).toEqual(none);
    expect(backspace(none)).toEqual(none);
  });

  test("a tree that lost a level drops it from the choice", () => {
    expect(reconcileFiling({ categoryId: "cSante", subcategoryId: "sGone" }, tree)).toEqual(sante);
    expect(reconcileFiling({ categoryId: "gone", subcategoryId: "sPharma" }, tree)).toEqual(none);
    const same = { categoryId: "cSante", subcategoryId: "sPharma" };
    expect(reconcileFiling(same, tree)).toBe(same);
  });

  test("markOf gives both names, or null", () => {
    expect(markOf(tree, { categoryId: "cSante", subcategoryId: "sPharma" })?.subcategory?.name).toBe("Pharmacie");
    expect(markOf(tree, sante)?.subcategory).toBeNull();
    expect(markOf(tree, none)).toBeNull();
  });

  test("row keys are distinct inside a group", () => {
    for (const group of buildPanel(tree, "", { categoryId: "cSante", subcategoryId: "sPharma" }, []).groups) {
      expect(new Set(group.rows.map(rowKey)).size).toBe(group.rows.length);
    }
  });
});

describe("names are cleaned like the server does (spaces collapsed)", () => {
  const tree: CategoryNode[] = [
    { id: "c1", name: "Café du coin", swatch: "blue", operationCount: 0, subcategories: [{ id: "s1", categoryId: "c1", name: "Petit noir", operationCount: 0 }] },
  ];
  test("parseQuery collapses inner runs of spaces on both sides", () => {
    expect(parseQuery("  café   du  coin  ›  petit   noir ")).toEqual({ parent: "café du coin", term: "petit noir" });
  });
  test("an existing name typed with extra spaces is not offered for creation", () => {
    expect(createRows(tree, "cafe   du coin", none)).toEqual([]);
    expect(createRows(tree, "cafe du coin › petit    noir", none)).toEqual([]);
  });
  test("searching ignores extra spaces too", () => {
    expect(searchRows(tree, "cafe   du").map((r) => r.kind)).toEqual(["category", "subcategory"]);
  });
  test("the length is that of the cleaned name", () => {
    const spaced = `a${" ".repeat(60)}b`;
    expect(createRows([], spaced, none)).toEqual([{ kind: "create-category", name: "a b", swatch: "blue" }]);
    expect(createRows([], "x".repeat(51), none)).toEqual([{ kind: "error", code: "name_too_long" }]);
  });
});
