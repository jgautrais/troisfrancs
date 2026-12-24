import { describe, expect, test } from "bun:test";
import {
  LIST_MAX,
  PAYEES_MAX,
  buildPayeePanel,
  choosablePayeeRows,
  cleanPayeeName,
  createRow,
  findByName,
  payeeRowKey,
  recentPayeeIds,
  resolveCreation,
  searchPayees,
  withPayee,
} from "./payee-picker";
import type { Payee } from "./payees-api";

const payee = (id: string, name: string, operationCount = 0): Payee => ({ id, name, defaultCategoryId: null, defaultSubcategoryId: null, defaultCategoryOffer: true, operationCount, unlabelledCount: 0, scheduleCount: 0 });
const list = [payee("p1", "Boulangerie", 4), payee("p2", "Café du coin", 12), payee("p3", "Le café bleu"), payee("p4", "Épicerie")];
const names = (rows: { kind: string; payee?: Payee }[]) => rows.map((r) => r.payee?.name ?? r.kind);

describe("names", () => {
  test("trimmed, runs of spaces collapsed", () => {
    expect(cleanPayeeName("  Café   du \t coin ")).toBe("Café du coin");
  });
  test("an existing name is found whatever the case and accents", () => {
    expect(findByName(list, "CAFE du COIN")?.id).toBe("p2");
    expect(findByName(list, "epicerie")?.id).toBe("p4");
    expect(findByName(list, "Café")).toBeUndefined();
    // Same equivalence as the database: ø is o, ß is ss, a typographic apostrophe is a straight one.
    const odd = [{ id: "q1", name: "Bjørn" }, { id: "q2", name: "Straße" }, { id: "q3", name: "L’épicerie" }] as typeof list;
    expect(findByName(odd, "Bjorn")?.id).toBe("q1");
    expect(findByName(odd, "STRASSE")?.id).toBe("q2");
    expect(findByName(odd, "l'epicerie")?.id).toBe("q3");
    expect(findByName(list, "   ")).toBeUndefined();
  });
});

describe("search", () => {
  test("`cafe` proposes `Café du coin` (accents and case ignored), the names starting with it first", () => {
    expect(searchPayees(list, "cafe").map((p) => p.name)).toEqual(["Café du coin", "Le café bleu"]);
  });
  test("a substring anywhere matches", () => {
    expect(searchPayees(list, "RIE").map((p) => p.name)).toEqual(["Boulangerie", "Épicerie"]);
  });
  test("nothing typed lists them all", () => {
    expect(searchPayees(list, "  ")).toHaveLength(4);
  });
});

describe("creation row", () => {
  test("offered for a name nobody has, trimmed and collapsed", () => {
    expect(createRow(list, "  Nouveau   lieu ")).toEqual({ kind: "create", name: "Nouveau lieu" });
  });
  test("not offered when the name exists, accents and case compared", () => {
    expect(createRow(list, "cafe du coin")).toBeNull();
    expect(createRow(list, "ÉPICERIE")).toBeNull();
  });
  test("a part of a name is not the name: `Café` still offers the creation", () => {
    expect(createRow(list, "Café")).toEqual({ kind: "create", name: "Café" });
  });
  test("nothing typed, nothing to create", () => {
    expect(createRow(list, "   ")).toBeNull();
  });
  test("a name over 100 characters is an error row", () => {
    expect(createRow(list, "x".repeat(101))).toEqual({ kind: "error", code: "name_too_long" });
    expect(createRow(list, "x".repeat(100))).toEqual({ kind: "create", name: "x".repeat(100) });
  });
  test("at 1000 payees the row is replaced by the limit error", () => {
    const full = Array.from({ length: PAYEES_MAX }, (_, i) => payee(`q${i}`, `Name ${i}`));
    expect(createRow(full, "Another")).toEqual({ kind: "error", code: "limit_reached" });
    expect(createRow(full, "name 5")).toBeNull();
  });
});

describe("panel", () => {
  test("typing: the creation row first, then the matches", () => {
    const panel = buildPayeePanel(list, "cafe b", null, []);
    expect(panel.groups.map((g) => g.id)).toEqual(["create", "results"]);
    expect(names(choosablePayeeRows(panel))).toEqual(["create", "Le café bleu"]);
  });
  test("an existing name: no creation row, the payee first and flagged, with the note", () => {
    const exact = buildPayeePanel(list, "Café du coin", null, []);
    expect(exact.groups.map((g) => g.id)).toEqual(["exists"]);
    expect(exact.note).toBe("exists");
    expect(exact.groups[0].rows[0]).toMatchObject({ kind: "payee", exists: true });
    expect(buildPayeePanel(list, "cafe du coin", null, []).groups.map((g) => g.id)).toEqual(["exists"]);
  });
  test("a partial name still offers the creation", () => {
    expect(buildPayeePanel(list, "cafe", null, []).groups.map((g) => g.id)).toEqual(["create", "results"]);
  });
  test("an exact match is moved ahead of the other matches", () => {
    const panel = buildPayeePanel([payee("a", "Café du coin chez Jo"), payee("b", "Café du coin")], "café du coin", null, []);
    expect(names(panel.groups[0].rows)).toEqual(["Café du coin", "Café du coin chez Jo"]);
  });
  test("no match: the creation row and `no results`", () => {
    const panel = buildPayeePanel(list, "zzz", null, []);
    expect(names(choosablePayeeRows(panel))).toEqual(["create"]);
    expect(panel.note).toBe("no-results");
  });
  test("without a query: recent first (no more than five), then all of them", () => {
    const panel = buildPayeePanel(list, "", null, ["p3", "p1", "gone"]);
    expect(panel.groups.map((g) => g.id)).toEqual(["recent", "all"]);
    expect(names(panel.groups[0].rows)).toEqual(["Le café bleu", "Boulangerie"]);
    expect(panel.groups[1].rows).toHaveLength(4);
    expect(panel.more).toBe(0);
  });
  test("no recent group when there is nothing recent", () => {
    expect(buildPayeePanel(list, "", null, []).groups.map((g) => g.id)).toEqual(["all"]);
  });
  test("no payee at all says so", () => {
    expect(buildPayeePanel([], "", null, []).note).toBe("no-payees");
  });
  test("never more than 50 rows; the rest is counted", () => {
    const many = Array.from({ length: 300 }, (_, i) => payee(`m${i}`, `Name ${String(i).padStart(3, "0")}`));
    const plain = buildPayeePanel(many, "", null, []);
    expect(choosablePayeeRows(plain)).toHaveLength(LIST_MAX);
    expect(plain.more).toBe(250);
    const withRecent = buildPayeePanel(many, "", null, ["m1", "m2"]);
    expect(choosablePayeeRows(withRecent)).toHaveLength(LIST_MAX);
    const typed = buildPayeePanel(many, "name", null, []);
    expect(typed.groups.flatMap((g) => g.rows).filter((r) => r.kind === "payee")).toHaveLength(LIST_MAX);
    expect(typed.more).toBe(250);
  });
  test("the sheet offers to clear a chosen payee", () => {
    expect(buildPayeePanel(list, "", "p1", [], true).groups[0]).toEqual({ id: "clear", rows: [{ kind: "clear" }] });
    expect(buildPayeePanel(list, "", null, [], true).groups[0].id).toBe("all");
  });
});

describe("recent payees", () => {
  test("the payees of the newest rows, once each, only those that exist, at most five", () => {
    const rows = [{ payeeId: "p2" }, { payeeId: null }, { payeeId: "p2" }, { payeeId: "gone" }, { payeeId: "p1" }];
    expect(recentPayeeIds(rows, list)).toEqual(["p2", "p1"]);
    const six = Array.from({ length: 8 }, (_, i) => payee(`r${i}`, `R${i}`));
    expect(recentPayeeIds(six.map((p) => ({ payeeId: p.id })), six)).toHaveLength(5);
  });
});

describe("a creation that loses a race", () => {
  const created = payee("new", "Nouveau");
  test("the payee created is the choice", () => {
    expect(resolveCreation({ value: created }, "Nouveau", null)).toBe(created);
  });
  test("name_taken takes the existing payee of the reloaded list (accents and case ignored)", () => {
    expect(resolveCreation({ code: "name_taken" }, "cafe DU coin", list)?.id).toBe("p2");
  });
  test("name_taken without the reloaded list, or an unknown name, resolves to nothing", () => {
    expect(resolveCreation({ code: "name_taken" }, "Café du coin", null)).toBeNull();
    expect(resolveCreation({ code: "name_taken" }, "Absent", list)).toBeNull();
  });
  test("any other error resolves to nothing", () => {
    expect(resolveCreation({ code: "limit_reached" }, "Café du coin", list)).toBeNull();
    expect(resolveCreation({ code: "network" }, "Café du coin", list)).toBeNull();
  });
  test("a payee joins the list in name order, once", () => {
    expect(withPayee(list, payee("n", "Épice")).map((p) => p.name)).toEqual(["Boulangerie", "Café du coin", "Épice", "Épicerie", "Le café bleu"]);
    expect(withPayee(list, list[0])).toHaveLength(4);
  });
});

describe("choosing an existing payee only", () => {
  const list = [payee("1", "Bakery"), payee("2", "Café"), payee("3", "Cafeteria")];
  const panel = (query: string) => buildPayeePanel(list, query, null, [], false, false);

  test("a new name offers no creation", () => {
    expect(panel("Florist")).toEqual({ groups: [], note: "no-results", more: 0 });
    expect(choosablePayeeRows(panel("Cafet")).map(payeeRowKey)).toEqual(["p:3"]);
  });
  test("an exact name is a plain match: nothing about creating it", () => {
    const found = panel("cafe");
    expect(found.note).toBeNull();
    expect(found.groups.map((g) => g.id)).toEqual(["results"]);
    expect(found.groups[0].rows.every((r) => r.kind === "payee" && !r.exists)).toBe(true);
  });
});
