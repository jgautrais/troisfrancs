import { operationErrorKey, type OperationField } from "./operation-form";
import { repeatErrorKey, type RepeatField } from "./recurrence-form";
import { scopeErrorKey } from "./recurrence-scope";
import { transferErrorKey, type TransferField } from "./transfer-form";

/** What the dialog does about a stale choice the server reported: reload the category tree, or the payee list. */
export type Drop = "level" | "payee" | "payee-if-gone";

/** What the dialog shows for the error code of a failed write (a rule, a scope, a transfer or an operation). */
export interface Failure {
  /** The dialog goes back to the form: a field is to blame. */
  backToForm: boolean;
  /** The field in error, with its message key. */
  error: { field: OperationField | TransferField; key: string } | null;
  /** The message key of the banner of the form. */
  formError: string | null;
  /** The field of the rule in error: its input is focused and the rule block shows its errors. */
  repeatField: RepeatField | null;
  /** What takes the focus: the first field in error, or the input of the rule. */
  focus: "error" | "repeat" | null;
  /** The reloads to do before the form shows again, in order. */
  drops: Drop[];
}

const failure = (part: Partial<Failure>): Failure => ({ backToForm: false, error: null, formError: null, repeatField: null, focus: null, drops: [], ...part });

export function failureOf(code: string, asTransfer: boolean): Failure {
  const scoped = scopeErrorKey(code);
  if (scoped) {
    if (scoped.field) return failure({ backToForm: true, error: { field: scoped.field, key: scoped.key }, focus: "error" });
    return failure({ formError: scoped.key });
  }
  const repeat = repeatErrorKey(code);
  if (repeat?.field === "date") return failure({ backToForm: true, error: { field: "date", key: repeat.key }, focus: "error" });
  if (repeat?.field) return failure({ backToForm: true, formError: repeat.key, repeatField: repeat.field, focus: "repeat" });
  if (repeat) return failure({ formError: repeat.key });
  if (asTransfer) {
    const failed = transferErrorKey(code);
    return failure(failed.field ? { backToForm: true, error: { field: failed.field, key: failed.key }, focus: "error" } : { formError: failed.key, focus: "error" });
  }
  const { field, key } = operationErrorKey(code);
  const drops: Drop[] = [];
  if (field === "category") drops.push("level");
  if (field === "payee") drops.push("payee");
  if (code === "description_or_payee_required") drops.push("payee-if-gone");
  return failure(field ? { backToForm: true, error: { field, key }, focus: "error", drops } : { formError: key, focus: "error", drops });
}
