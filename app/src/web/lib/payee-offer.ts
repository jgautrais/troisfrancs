/** The offer, in the form of a new transaction or recurrence, to make its category the default of its payee. */
import type { CategoryNode, Filing } from "./category-manage";
import { markOf } from "./category-picker";
import type { PayeeNode } from "./payee-manage";

/** What an answer writes on the payee. */
export type PayeeChange = { defaultCategoryId: string | null; defaultSubcategoryId: string | null } | { defaultCategoryOffer: boolean };

/** What the offer is about: the names are those shown, the filing the one an acceptance saves. */
export interface Offer {
  payeeId: string;
  payee: string;
  /** "Category", or "Category › Subcategory". */
  category: string;
  filing: Filing;
}

export interface OfferForm {
  /** A new transaction or recurrence: never an edit, a rule or a transfer. */
  creating: boolean;
  payeeId: string | null;
  filing: Filing;
  payees: readonly PayeeNode[] | null;
  tree: readonly CategoryNode[] | null;
}

/** An answer waiting for the save. */
export interface Answer {
  kind: "accepted" | "muted";
  offer: Offer;
}

export type OfferState = Answer | { kind: "offer"; offer: Offer };

function offerFor({ payeeId, filing, payees, tree }: OfferForm): Offer | null {
  const payee = payees?.find((p) => p.id === payeeId);
  const mark = tree ? markOf(tree, filing) : null;
  if (!payee || !mark || payee.defaultCategoryId || !payee.defaultCategoryOffer) return null;
  const category = mark.subcategory ? `${mark.category.name}\u00a0› ${mark.subcategory.name}` : mark.category.name;
  return { payeeId: payee.id, payee: payee.name, category, filing: { categoryId: filing.categoryId, subcategoryId: filing.subcategoryId } };
}

/** An answer is for one payee; an acceptance is also for the category it named. An answer that no longer holds is gone for good. */
export function answerStillHolds({ kind, offer }: Answer, payeeId: string | null, filing: Filing): boolean {
  if (offer.payeeId !== payeeId) return false;
  return kind === "muted" || (offer.filing.categoryId === filing.categoryId && offer.filing.subcategoryId === filing.subcategoryId);
}

/** What the form shows under its category: the offer, the answer given to it, or nothing. */
export function offerState(form: OfferForm, answer: Answer | null): OfferState | null {
  if (!form.creating) return null;
  if (answer && answerStillHolds(answer, form.payeeId, form.filing)) return answer;
  const offer = offerFor(form);
  return offer ? { kind: "offer", offer } : null;
}

export interface PendingChange {
  payeeId: string;
  payee: string;
  kind: Answer["kind"];
  change: PayeeChange;
}

/** The change of the payee to write once the transaction or the recurrence is saved; null when nothing was answered. */
export function pendingChange(state: OfferState | null): PendingChange | null {
  if (!state || state.kind === "offer") return null;
  const { payeeId, payee, filing } = state.offer;
  const change = state.kind === "muted" ? { defaultCategoryOffer: false } : { defaultCategoryId: filing.categoryId, defaultSubcategoryId: filing.subcategoryId };
  return { payeeId, payee, kind: state.kind, change };
}
