import { m } from "../paraglide/messages";
import type { FlowTexts } from "../lib/operation-flow";

/** The sentences of `operationFlow`, the same wherever a transaction is saved. */
export const flowTexts = (): FlowTexts => ({
  saved: m.operation_saved(),
  deleted: m.operation_deleted(),
  undo: m.toast_undo(),
  deleteError: m.operation_delete_error(),
  restored: m.operation_restored(),
  restoredNoCategory: m.operation_restored_no_category(),
  restoredNoSubcategory: m.operation_restored_no_subcategory(),
  restoredNoPayee: m.operation_restored_no_payee(),
  restoredNoPayeeNamed: m.operation_restored_no_payee_named(),
  restoredNoPayeeCategory: m.operation_restored_no_payee_category(),
  restoredNoPayeeSubcategory: m.operation_restored_no_payee_subcategory(),
  restoredNoPayeeNamedCategory: m.operation_restored_no_payee_named_category(),
  restoredNoPayeeNamedSubcategory: m.operation_restored_no_payee_named_subcategory(),
  restoreError: m.operation_restore_error(),
  transferSaved: m.transfer_saved(),
  repeatCreated: (count: number) => (count === 1 ? m.recur_toast_created_one() : m.recur_toast_created_many({ count })),
  transferDeleted: m.transfer_deleted(),
  seeRecurrences: m.recur_see_all(),
  occurrencesDeleted: (count: number) => (count === 1 ? m.recur_toast_deleted_one() : m.recur_toast_deleted_many({ count })),
});
