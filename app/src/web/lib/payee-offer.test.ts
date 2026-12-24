import { expect, test } from "bun:test";
import type { CategoryNode, Filing } from "./category-manage";
import { answerStillHolds, offerState, pendingChange, type Answer, type OfferForm } from "./payee-offer";

const tree: CategoryNode[] = [
  { id: "food", name: "Food", swatch: "blue", operationCount: 0, subcategories: [{ id: "bread", categoryId: "food", name: "Bread", operationCount: 0 }] },
  { id: "home", name: "Home", swatch: "teal", operationCount: 0, subcategories: [] },
];
const payee = (id: string, name: string, defaultCategoryId: string | null = null, defaultCategoryOffer = true) =>
  ({ id, name, defaultCategoryId, defaultSubcategoryId: null, defaultCategoryOffer, operationCount: 0, unlabelledCount: 0, scheduleCount: 0 });
const payees = [payee("bakery", "Bakery"), payee("landlord", "Landlord", "home"), payee("market", "Market", null, false), payee("kiosk", "Kiosk")];
const filed = (categoryId: string | null, subcategoryId: string | null = null): Filing => ({ categoryId, subcategoryId });
const form = (payeeId: string | null, filing: Filing, more: Partial<OfferForm> = {}): OfferForm => ({ creating: true, payeeId, filing, payees, tree, ...more });

test("offers the category and subcategory of the form for a payee without a default", () => {
  expect(offerState(form("bakery", filed("food", "bread")), null)).toEqual({
    kind: "offer",
    offer: { payeeId: "bakery", payee: "Bakery", category: "Food\u00a0› Bread", filing: filed("food", "bread") },
  });
  expect(offerState(form("bakery", filed("home")), null)?.offer.category).toBe("Home");
});

test("offers nothing without both a payee and a category, to a payee with a default or opted out, or outside a creation", () => {
  expect(offerState(form(null, filed("food")), null)).toBeNull();
  expect(offerState(form("bakery", filed(null)), null)).toBeNull();
  // A default, even another one than the category of the form.
  expect(offerState(form("landlord", filed("food")), null)).toBeNull();
  expect(offerState(form("market", filed("food")), null)).toBeNull();
  expect(offerState(form("bakery", filed("food"), { creating: false }), null)).toBeNull();
  expect(offerState(form("unknown", filed("food")), null)).toBeNull();
  expect(offerState(form("bakery", filed("gone")), null)).toBeNull();
  expect(offerState(form("bakery", filed("food"), { tree: null }), null)).toBeNull();
  expect(offerState(form("bakery", filed("food"), { payees: null }), null)).toBeNull();
});

const answer = (kind: Answer["kind"]): Answer => ({ kind, offer: { payeeId: "bakery", payee: "Bakery", category: "Food", filing: filed("food") } });

test("an answer takes the place of the offer until the save", () => {
  expect(offerState(form("bakery", filed("food")), answer("accepted"))).toEqual(answer("accepted"));
  expect(offerState(form("bakery", filed("food")), answer("muted"))).toEqual(answer("muted"));
  expect(offerState(form("bakery", filed("food"), { creating: false }), answer("accepted"))).toBeNull();
});

test("an acceptance is dropped with another category or payee, an opt-out with another payee only", () => {
  expect(answerStillHolds(answer("accepted"), "bakery", filed("food"))).toBe(true);
  expect(answerStillHolds(answer("accepted"), "bakery", filed("food", "bread"))).toBe(false);
  expect(answerStillHolds(answer("accepted"), "bakery", filed("home"))).toBe(false);
  expect(answerStillHolds(answer("accepted"), "bakery", filed(null))).toBe(false);
  expect(answerStillHolds(answer("accepted"), "kiosk", filed("food"))).toBe(false);
  expect(answerStillHolds(answer("muted"), "bakery", filed("home"))).toBe(true);
  expect(answerStillHolds(answer("muted"), "bakery", filed(null))).toBe(true);
  expect(answerStillHolds(answer("muted"), "kiosk", filed("food"))).toBe(false);
  expect(answerStillHolds(answer("muted"), null, filed("food"))).toBe(false);
});

test("only an answer still shown is written after the save", () => {
  expect(pendingChange(offerState(form("bakery", filed("food")), answer("accepted")))).toEqual({
    payeeId: "bakery",
    payee: "Bakery",
    kind: "accepted",
    change: { defaultCategoryId: "food", defaultSubcategoryId: null },
  });
  expect(pendingChange(offerState(form("bakery", filed("food")), answer("muted")))?.change).toEqual({ defaultCategoryOffer: false });
  expect(pendingChange(offerState(form("bakery", filed("food")), null))).toBeNull();
  expect(pendingChange(offerState(form("bakery", filed("food"), { creating: false }), answer("muted")))).toBeNull();
});
