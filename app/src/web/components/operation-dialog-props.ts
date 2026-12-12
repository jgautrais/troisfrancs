import type { Account } from "../lib/accounts";
import type { TransferDeletion } from "../lib/operation-flow";
import type { StoredTransfer } from "../lib/transfers-api";
import type { TransferValues } from "../lib/transfer-form";
import type { Payee } from "../lib/payees-api";
import type { CategoryNode, Filing } from "../lib/category-manage";
import type { CategoryLabel } from "../lib/category-mark";
import type { OperationValues } from "../lib/operation-form";
import type { Scope } from "../lib/recurrence-scope";

/**
 * The props of `OperationDialog`. It creates (`operation` absent) or edits an operation, in a modal dialog that is a
 * sheet fixed to the bottom of the screen (DESIGN.md, "Operation dialog"). `onsaved` gets the stored operation, `ondelete`
 * is called for the Delete button (the page deletes and offers the undo), `onclose` when the dialog goes away.
 *
 * The same dialog edits a transfer: a new one through the "Transfer" choice of the switch (offered on creation
 * only), an existing one when `transfer` is given (the entry point of the lists: `transferFromRow`). A transfer is
 * saved and deleted by the dialog itself (`ontransfersaved`, `ontransferdeleted`).
 */
export interface OperationDialogProps {
  workspaceId: string;
  accounts: Account[];
  operation?: OperationValues & Partial<CategoryLabel>;
  /** A transfer to edit: the dialog opens in transfer mode with its values. */
  transfer?: TransferValues;
  /** Source account preselected for a new transfer: the account of the page, none elsewhere. */
  transferSourceId?: string;
  /** Account preselected for a new operation. */
  accountId: string;
  today: string;
  /** The category tree of the workspace (the page owns it, the selector adds what it creates); null until loaded. */
  categories?: CategoryNode[] | null;
  /** The category pairs of the newest operations, for the "Recent" group of the selector. */
  recent?: Filing[];
  /** The payees of the workspace (the page owns them, the selector adds what it creates); null until loaded. */
  payees?: Payee[] | null;
  /** The ids of the payees of the newest operations, for the "Recent" group of the selector. */
  recentPayees?: string[];
  /** `message` replaces the toast of the page (a scoped edit, a changed rule); `ruleChanged`: it is the rule that changed (the toast offers the list of recurrences). */
  onsaved: (operation: OperationValues, created: boolean, occurrenceCount?: number, message?: string, ruleChanged?: boolean) => void;
  /** `scoped` is given for an occurrence: how far the deletion goes, and the browser's today. */
  ondelete?: (operation: OperationValues, scoped?: { scope: Scope; today: string }) => void;
  /** Opens an occurrence straight on the scope step of its deletion (the Delete key of a list row). */
  startStep?: "delete";
  /** The Recurrences page edits a rule without an occurrence: the id of its Schedule, and the dialog opens as the rule editor. */
  editRule?: string;
  /** A new item that repeats: the "Repeat" block is on when the dialog opens (the "Add a recurrence" button). */
  startRepeat?: boolean;
  /** The rule editor opened with `editRule` was saved: the toast text. */
  onrulesaved?: (message: string) => void;
  ontransfersaved?: (transfer: StoredTransfer, created: boolean, occurrenceCount?: number, message?: string, ruleChanged?: boolean) => void;
  ontransferdeleted?: (deletion?: TransferDeletion) => void;
  onclose: () => void;
}
