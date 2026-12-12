import type { OperationField } from "../lib/operation-form";
import type { TransferField } from "../lib/transfer-form";
import type { RepeatField } from "../lib/recurrence-form";

export const fieldIds: Record<OperationField | TransferField, string> = {
  source: "transfer-source",
  target: "transfer-target",
  amount: "operation-amount",
  payee: "operation-payee",
  description: "operation-description",
  category: "operation-category",
  date: "operation-date",
  account: "operation-account",
};
export const repeatIds: Record<RepeatField, string> = { interval: "recur-interval", endDate: "recur-end-date", count: "recur-count" };
