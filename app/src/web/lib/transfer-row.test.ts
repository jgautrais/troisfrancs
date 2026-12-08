import { expect, test } from "bun:test";
import { rowKind, transferBodyOfRow, transferSentence, type TransferRowFields } from "./transfer-row";

const base: TransferRowFields = {
  id: "o1", accountId: "a", accountName: "Courant", accountColor: "blue", amount: -5000, date: "2026-03-05", description: null, cleared: false,
  transfer: { id: "t1", counterpartAccountId: "b" }, merged: false, counterpartAccountName: "Livret", counterpartAccountColor: "green",
};

test("an ordinary operation is none of the transfer kinds", () => {
  expect(rowKind({ ...base, transfer: null, merged: false, counterpartAccountName: null, counterpartAccountColor: null })).toEqual({ kind: "operation" });
  expect(rowKind({ ...base, transfer: undefined })).toEqual({ kind: "operation" });
});

test("a merged row reads from the source to the target", () => {
  expect(rowKind({ ...base, merged: true })).toEqual({ kind: "merged", from: { name: "Courant", color: "blue" }, to: { name: "Livret", color: "green" } });
});

test("a side alone is told 'to' for the source side and 'from' for the target side, with the account of the other side", () => {
  expect(rowKind(base)).toEqual({ kind: "side", direction: "to", counterpart: { name: "Livret", color: "green" } });
  expect(rowKind({ ...base, amount: 5000, accountName: "Livret", counterpartAccountName: "Courant" })).toEqual({
    kind: "side",
    direction: "from",
    counterpart: { name: "Courant", color: "green" },
  });
});

const texts = { merged: (p: { from: string; to: string }) => `${p.from} → ${p.to}`, to: (p: { account: string }) => `Virement vers ${p.account}`, from: (p: { account: string }) => `Virement depuis ${p.account}` };

test("the sentence names the accounts and keeps the description", () => {
  expect(transferSentence({ ...base, merged: true }, texts)).toBe("Courant → Livret");
  expect(transferSentence(base, texts)).toBe("Virement vers Livret");
  expect(transferSentence({ ...base, description: " Épargne ", amount: 5000 }, texts)).toBe("Virement depuis Livret · Épargne");
});

test("the undo body of a source side, a target side and a merged row is the same transfer", () => {
  const body = { sourceAccountId: "a", targetAccountId: "b", amount: 5000, date: "2026-03-05", description: "Épargne", cleared: true };
  const source = { ...base, description: "Épargne", cleared: true, transfer: { id: "t1", counterpartAccountId: "b" } };
  expect(transferBodyOfRow(source)).toEqual(body);
  expect(transferBodyOfRow({ ...source, merged: true })).toEqual(body);
  expect(transferBodyOfRow({ ...source, accountId: "b", amount: 5000, transfer: { id: "t1", counterpartAccountId: "a" } })).toEqual(body);
});
