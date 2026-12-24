import { foldName } from "./unaccent";

export const PAYEES_MAX = 1000;
export const PAYEE_NAME_MAX = 100;
/** From this many payees the directory shows its rail of letters. */
export const RAIL_FROM = 40;

/** A payee as the page lists it: its operations, and those among them without description. */
export interface PayeeNode {
  id: string;
  name: string;
  /** What the form fills in when the payee is chosen. */
  defaultCategoryId: string | null;
  defaultSubcategoryId: string | null;
  /** False once someone asked not to be offered a default category for this payee. */
  defaultCategoryOffer: boolean;
  operationCount: number;
  unlabelledCount: number;
  /** Recurrences that carry the payee, ended ones included. */
  scheduleCount: number;
}

export type PayeeNameErrorKey = "payee_error_empty" | "payee_error_too_long" | "payee_error_taken";

const collator = new Intl.Collator("en", { sensitivity: "base" });

/** A name as the server stores it: trimmed, runs of spaces collapsed to one, composed (NFC). */
export const cleanPayeeName = (name: string) => name.trim().replace(/\s+/g, " ").normalize("NFC");

/** Why a name cannot be used among the other payees, or null. `ownId` may keep its own name (case and accents included). */
export function validatePayeeName(name: string, payees: readonly { id: string; name: string }[], ownId?: string): PayeeNameErrorKey | null {
  const clean = cleanPayeeName(name);
  if (clean.length === 0) return "payee_error_empty";
  if (clean.length > PAYEE_NAME_MAX) return "payee_error_too_long";
  if (payees.some((p) => p.id !== ownId && fold(p.name) === fold(clean))) return "payee_error_taken";
  return null;
}

/** Lower case without accents, as the database compares names (ø is o, ß is ss...): searching, grouping, "taken". */
const fold = foldName;

/** The payees whose name contains the query, case and accents ignored; a blank query returns the list itself. */
export function searchPayees<T extends { name: string }>(payees: T[], query: string): T[] {
  const needle = fold(query.trim());
  return needle === "" ? payees : payees.filter((p) => fold(p.name).includes(needle));
}

export interface PayeeGroup {
  /** "A" to "Z", or "" for every other initial (shown as "Other"). */
  letter: string;
  payees: PayeeNode[];
}

/** The directory: A to Z in order, then the other initials; each group keeps the order of the list. */
export function groupByInitial(payees: PayeeNode[]): PayeeGroup[] {
  const groups = new Map<string, PayeeNode[]>();
  for (const payee of payees) {
    const first = fold(payee.name).charAt(0).toUpperCase();
    const letter = /^[A-Z]$/.test(first) ? first : "";
    groups.set(letter, [...(groups.get(letter) ?? []), payee]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a < b ? -1 : 1))
    .map(([letter, list]) => ({ letter, payees: list }));
}

const byName = (a: PayeeNode, b: PayeeNode) => collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The list with a payee created or replaced (renamed), in name order. */
export const payeeSaved = (payees: PayeeNode[], saved: PayeeNode): PayeeNode[] => [...payees.filter((p) => p.id !== saved.id), saved].sort(byName);

export const payeeDeleted = (payees: PayeeNode[], id: string): PayeeNode[] => payees.filter((p) => p.id !== id);

/** The list once `fromId` is merged into `kept`, which comes back with its new counts. */
export const payeeMerged = (payees: PayeeNode[], fromId: string, kept: PayeeNode): PayeeNode[] => payeeSaved(payeeDeleted(payees, fromId), kept);

export interface MessagePart {
  key: string;
  params: Record<string, number>;
}

/** The sentences of the deletion dialog: how many operations lose their payee, and, if some have no description, that they keep the name. */
export function deleteBody(operations: number, unlabelled: number): MessagePart[] {
  const size = operations === 0 ? "none" : operations === 1 ? "one" : "many";
  const parts: MessagePart[] = [{ key: `payee_delete_${size}`, params: operations > 1 ? { count: operations } : {} }];
  if (operations > 0 && unlabelled > 0) parts.push({ key: `payee_delete_kept_${unlabelled === 1 ? "one" : "many"}`, params: {} });
  return parts;
}

/** Zero is singular in French. */
const isSingular = (count: number, locale: string) => count === 1 || (count === 0 && locale === "fr");

/** "1 transaction", "12 transactions". */
export const opsKey = (count: number, locale: string) => (isSingular(count, locale) ? "payee_ops_one" : "payee_ops_many");

/** "1 recurrence", "3 recurrences". */
export const schedulesKey = (count: number, locale: string) => (isSingular(count, locale) ? "payee_schedules_one" : "payee_schedules_many");

/** Message key for an error code of `/api/workspaces/:id/payees`. */
export function payeeErrorKey(code: string): string {
  switch (code) {
    case "name_taken":
      return "payee_error_taken";
    case "invalid_name":
      return "payee_error_too_long";
    case "limit_reached":
      return "payee_error_limit";
    case "payee_not_found":
      return "payee_error_gone";
    case "category_gone":
    case "subcategory_gone":
    case "subcategory_mismatch":
      return "payee_default_gone";
    case "payee_used_by_schedule":
      return "payee_error_schedule";
    case "same_payee":
      return "payee_error_same";
    case "invalid_target":
      return "payee_error_target";
    default:
      return "payee_error_generic";
  }
}
