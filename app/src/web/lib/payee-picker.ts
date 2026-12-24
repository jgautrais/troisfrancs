/**
 * Pure logic of the payee selector of the operation dialog (DESIGN.md, "Payee selector"): the search, the rows of the
 * panel, the creation row, the existing-name rule and the recovery from a concurrent creation. The component only draws it.
 */
import { foldName as fold } from "./unaccent";
import type { Payee } from "./payees-api";

export { fold };
export { highlight } from "./category-picker";

import { PAYEES_MAX, PAYEE_NAME_MAX, cleanPayeeName } from "./payee-manage";

export { PAYEES_MAX, PAYEE_NAME_MAX, cleanPayeeName };
export const RECENT_MAX = 5;
/** The panel never shows more rows than this: the rest is announced, the search does the work. */
export const LIST_MAX = 50;

/** The payee with this name, case and accents ignored. */
export const findByName = (payees: readonly Payee[], name: string): Payee | undefined => {
  const wanted = fold(cleanPayeeName(name));
  return wanted === "" ? undefined : payees.find((p) => fold(p.name) === wanted);
};

/** The payees containing the query (case and accents ignored): those starting with it first, each group in list order. */
export function searchPayees(payees: readonly Payee[], query: string): Payee[] {
  const needle = fold(cleanPayeeName(query));
  if (needle === "") return [...payees];
  const starts: Payee[] = [];
  const inside: Payee[] = [];
  for (const payee of payees) {
    const at = fold(payee.name).indexOf(needle);
    if (at === 0) starts.push(payee);
    else if (at > 0) inside.push(payee);
  }
  return [...starts, ...inside];
}

export type PayeeRow =
  | { kind: "payee"; payee: Payee; /** The typed name is this payee's: "Existe déjà". */ exists: boolean }
  | { kind: "create"; name: string }
  | { kind: "error"; code: "name_too_long" | "limit_reached" }
  /** Mobile sheet only: the way to clear the choice. */
  | { kind: "clear" };

export type PayeeGroupId = "clear" | "create" | "exists" | "results" | "recent" | "all";

export interface PayeeGroup {
  id: PayeeGroupId;
  rows: PayeeRow[];
}

export interface PayeePanel {
  groups: PayeeGroup[];
  /** Under the rows: nothing matches, the workspace has no payee, or the typed name exists. */
  note: "no-results" | "no-payees" | "exists" | null;
  /** Rows left out of the 50 shown ("250 more: keep typing"). */
  more: number;
}

/** The creation row, an error row or nothing (empty query, or the name exists) for what is typed. */
export function createRow(payees: readonly Payee[], query: string): PayeeRow | null {
  const name = cleanPayeeName(query);
  if (name === "" || findByName(payees, name)) return null;
  if (name.length > PAYEE_NAME_MAX) return { kind: "error", code: "name_too_long" };
  if (payees.length >= PAYEES_MAX) return { kind: "error", code: "limit_reached" };
  return { kind: "create", name };
}

/** The ids of the payees of the newest operations (rows newest first), once each, only those that still exist. */
export function recentPayeeIds(rows: readonly { payeeId?: string | null }[], payees: readonly Payee[], limit = RECENT_MAX): string[] {
  const known = new Set(payees.map((p) => p.id));
  const out: string[] = [];
  for (const row of rows) {
    if (out.length >= limit) break;
    if (row.payeeId && known.has(row.payeeId) && !out.includes(row.payeeId)) out.push(row.payeeId);
  }
  return out;
}

/**
 * What the panel lists: with a query the creation row, then the matches; without, the recent payees, then all of them.
 * Without `creatable` (the choice of an existing payee, as in a merge) there is no creation row nor anything about it.
 */
export function buildPayeePanel(payees: readonly Payee[], query: string, chosenId: string | null, recentIds: readonly string[], sheet = false, creatable = true): PayeePanel {
  const groups: PayeeGroup[] = [];
  if (sheet && chosenId) groups.push({ id: "clear", rows: [{ kind: "clear" }] });
  if (cleanPayeeName(query) !== "") {
    const create = creatable ? createRow(payees, query) : null;
    if (create) groups.push({ id: "create", rows: [create] });
    const existing = creatable ? findByName(payees, query) : undefined;
    const found = searchPayees(payees, query);
    // The payee of that name comes first, flagged: no creation is offered.
    const ordered = existing ? [existing, ...found.filter((p) => p.id !== existing.id)] : found;
    const shown = ordered.slice(0, LIST_MAX);
    if (shown.length) groups.push({ id: existing ? "exists" : "results", rows: shown.map((payee) => ({ kind: "payee", payee, exists: payee === existing })) });
    return { groups, note: existing ? "exists" : found.length === 0 ? "no-results" : null, more: ordered.length - shown.length };
  }
  if (payees.length === 0) return { groups, note: "no-payees", more: 0 };
  const byId = new Map(payees.map((p) => [p.id, p]));
  const recent = recentIds.map((id) => byId.get(id)).filter((p): p is Payee => !!p).slice(0, RECENT_MAX);
  if (recent.length) groups.push({ id: "recent", rows: recent.map((payee) => ({ kind: "payee", payee, exists: false })) });
  const room = Math.max(0, LIST_MAX - recent.length);
  const shown = payees.slice(0, room);
  groups.push({ id: "all", rows: shown.map((payee) => ({ kind: "payee", payee, exists: false })) });
  return { groups, note: null, more: payees.length - shown.length };
}

/** The rows the arrow keys walk through (an error row is not a choice). */
export const choosablePayeeRows = (panel: PayeePanel): PayeeRow[] => panel.groups.flatMap((g) => g.rows).filter((r) => r.kind !== "error");

export function payeeRowKey(row: PayeeRow): string {
  switch (row.kind) {
    case "payee":
      return `p:${row.payee.id}`;
    case "create":
      return "create";
    case "clear":
      return "clear";
    case "error":
      return `error:${row.code}`;
  }
}

export const isChosenPayee = (row: PayeeRow, chosenId: string | null): boolean => row.kind === "payee" && chosenId !== null && row.payee.id === chosenId;

/**
 * The payee a creation resolves to: the one created, or, when the server says the name is taken (a concurrent
 * creation), the existing one of the reloaded list. Null when neither is there (the error then shows).
 */
export function resolveCreation(out: { value: Payee } | { code: string }, name: string, reloaded: readonly Payee[] | null): Payee | null {
  if ("value" in out) return out.value;
  return out.code === "name_taken" && reloaded ? (findByName(reloaded, name) ?? null) : null;
}

/** The list with a payee added in name order (accents and case ignored), without duplicating an id. */
export function withPayee(payees: readonly Payee[], added: Payee): Payee[] {
  const collator = new Intl.Collator("en", { sensitivity: "base" });
  return [...payees.filter((p) => p.id !== added.id), added].sort((a, b) => collator.compare(a.name, b.name));
}
