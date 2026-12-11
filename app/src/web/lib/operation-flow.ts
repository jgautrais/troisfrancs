import { createOperation, deleteOccurrence, deleteOperation, type Restore } from "./operations-api";
import { createTransfer } from "./transfers-api";
import type { TransferBody } from "./transfer-form";
import type { Scope } from "./recurrence-scope";
import { restorePayload, withoutGoneLevel, withoutPayee, type OperationValues } from "./operation-form";
import { recurrencesPath } from "./routes";
import { plainToast, undoToast, type ToastData } from "./toast";

/** How long a saved or restored row flashes, on the account page and on the home page. */
export const FLASH_MS = 1700;

/** The sentences of the flow, given by the page (the generated messages stay out of the pure modules). */
export interface FlowTexts {
  saved: string;
  deleted: string;
  undo: string;
  deleteError: string;
  restored: string;
  restoredNoCategory: string;
  restoredNoSubcategory: string;
  restoredNoPayee: string;
  /** The payee is gone and its name became the description. */
  restoredNoPayeeNamed: string;
  /** The payee and the category (or only the subcategory) are both gone. */
  restoredNoPayeeCategory: string;
  restoredNoPayeeSubcategory: string;
  restoredNoPayeeNamedCategory: string;
  restoredNoPayeeNamedSubcategory: string;
  restoreError: string;
  /** A transfer was saved or deleted from the dialog (no undo: the list flow of the transfers is separate). */
  transferSaved: string;
  transferDeleted: string;
  /** "Recurrence created: 12 occurrences."; absent where the page cannot create one. */
  repeatCreated?: (count: number) => string;
  /** The action of the toast of a changed rule: "See all recurrences". */
  seeRecurrences: string;
  /** "11 occurrences deleted.": several occurrences went at once (no undo). */
  occurrencesDeleted: (count: number) => string;
}

/** What the flow asks of the page that hosts the dialog. */
export interface FlowHost {
  workspaceId: () => string;
  toast: (toast: ToastData) => void;
  /** Highlights the row of this operation, if it is listed. */
  flash: (id: string) => void;
  /** Loads the lists and the balances again. `immediate`: no hold of a pointed row is waited for. */
  refresh: () => void;
  /** The tree of categories changed under the dialog (a level of the undone operation was gone). */
  categoriesChanged?: () => void;
  /** The payee of the undone operation was gone (it was restored without it). */
  payeesChanged?: () => void;
  /** Goes to another address (the action of the "Recurrence changed" toast); the page's full load by default. */
  navigate?: (path: string) => void;
}

export interface FlowApi {
  createOperation: typeof createOperation;
  deleteOperation: typeof deleteOperation;
  deleteOccurrence: typeof deleteOccurrence;
  /** Puts a deleted occurrence of a recurring transfer back (the undo of the dialog). */
  createTransfer?: typeof createTransfer;
}

/** What the dialog tells the flow once a transfer is deleted: how many occurrences went, and how to put back the only one. */
export interface TransferDeletion {
  count: number;
  undo?: { body: TransferBody; restore: Restore };
}

/** The message of an undo that had to leave something out: the payee, a category level, or both. */
function restoredText(t: FlowTexts, payeeDropped: boolean, dropped: "category" | "subcategory" | null, named: boolean): string {
  if (payeeDropped && dropped) {
    if (dropped === "category") return named ? t.restoredNoPayeeNamedCategory : t.restoredNoPayeeCategory;
    return named ? t.restoredNoPayeeNamedSubcategory : t.restoredNoPayeeSubcategory;
  }
  if (payeeDropped) return named ? t.restoredNoPayeeNamed : t.restoredNoPayee;
  if (dropped === "category") return t.restoredNoCategory;
  if (dropped === "subcategory") return t.restoredNoSubcategory;
  return t.restored;
}

/**
 * Save, delete and undo of an operation edited in `OperationDialog`: the same on the account page and on the home page.
 * The undo creates the operation again (the server gives it a new identity); when its category or subcategory was
 * deleted meanwhile (422), it comes back without that level; when its payee was, it comes back without it and keeps
 * the payee's name as its description if it had none. The message says so.
 */
export function operationFlow(host: FlowHost, texts: () => FlowTexts, api: FlowApi = { createOperation, deleteOperation, deleteOccurrence }) {
  function saved(operation: OperationValues, _created?: boolean, occurrenceCount?: number, message?: string, ruleChanged?: boolean) {
    const t = texts();
    const go = () => (host.navigate ?? ((path: string) => location.assign(path)))(recurrencesPath(host.workspaceId()));
    if (ruleChanged && message) host.toast(undoToast(message, t.seeRecurrences, go));
    else host.toast(plainToast(message ?? (occurrenceCount !== undefined && t.repeatCreated ? t.repeatCreated(occurrenceCount) : t.saved)));
    host.flash(operation.id);
    host.refresh();
  }

  async function restore(operation: OperationValues) {
    const restoring: Restore | null = operation.scheduleId && operation.slot ? { scheduleId: operation.scheduleId, slot: operation.slot, exception: operation.exception === true } : null;
    let body: ReturnType<typeof restorePayload> & { restore?: Restore } = restoring ? { ...restorePayload(operation), restore: restoring } : restorePayload(operation);
    let dropped: "category" | "subcategory" | null = null;
    let payeeDropped = false;
    let out: Awaited<ReturnType<typeof createOperation>>;
    for (let attempt = 0; ; attempt++) {
      try {
        out = await api.createOperation(host.workspaceId(), body);
      } catch {
        out = { code: "network" };
      }
      if (!("code" in out) || attempt >= 3) break;
      if (out.code === "payee_gone" && !payeeDropped) {
        payeeDropped = true;
        body = withoutPayee(body, operation.payeeName);
        continue;
      }
      const retry = withoutGoneLevel(body, out.code);
      if (!retry) break;
      body = retry.body;
      dropped = dropped === "category" || retry.dropped === "category" ? "category" : "subcategory";
    }
    const t = texts();
    if ("code" in out) {
      host.toast(plainToast(t.restoreError));
      return;
    }
    host.toast(plainToast(restoredText(t, payeeDropped, dropped, !operation.description?.trim())));
    if (dropped) host.categoriesChanged?.();
    if (payeeDropped) host.payeesChanged?.();
    host.flash(out.operation.id);
    host.refresh();
  }

  /**
   * Deletes an operation. An occurrence goes with a scope: itself alone (the date is skipped, and the undo puts it back at
   * its slot), or from this one on (several at once: a message with their number, no undo).
   */
  async function remove(operation: OperationValues, scoped?: { scope: Scope; today: string }) {
    let code: string | null;
    let deleted = 1;
    const asked = scoped ?? (operation.scheduleId ? { scope: "occurrence" as const, today: "" } : undefined);
    try {
      if (asked && operation.scheduleId) {
        const out = await api.deleteOccurrence(host.workspaceId(), operation.id, asked.scope, asked.today);
        code = "code" in out ? out.code : null;
        if (!("code" in out)) deleted = out.deleted;
      } else code = await api.deleteOperation(host.workspaceId(), operation.id);
    } catch {
      code = "network";
    }
    const t = texts();
    if (code && code !== "operation_not_found") {
      host.toast(plainToast(t.deleteError));
      return;
    }
    host.refresh();
    if (asked && asked.scope !== "occurrence") return host.toast(plainToast(t.occurrencesDeleted(deleted)));
    host.toast(undoToast(t.deleted, t.undo, () => restore(operation)));
  }

  /**
   * A transfer saved in the dialog: the toast (`message` replaces it: a scoped edit, a changed rule; a recurrence that was
   * created says how many occurrences it made), a flash on its source side, and the lists and balances again.
   */
  function transferSaved(transfer: { sourceOperationId: string }, _created?: boolean, occurrenceCount?: number, message?: string, ruleChanged?: boolean) {
    const t = texts();
    const go = () => (host.navigate ?? ((path: string) => location.assign(path)))(recurrencesPath(host.workspaceId()));
    if (ruleChanged && message) host.toast(undoToast(message, t.seeRecurrences, go));
    else host.toast(plainToast(message ?? (occurrenceCount !== undefined && t.repeatCreated ? t.repeatCreated(occurrenceCount) : t.transferSaved)));
    host.flash(transfer.sourceOperationId);
    host.refresh();
  }

  async function restoreTransfer(undo: NonNullable<TransferDeletion["undo"]>) {
    let out: Awaited<ReturnType<typeof createTransfer>>;
    try {
      out = await (api.createTransfer ?? createTransfer)(host.workspaceId(), { ...undo.body, restore: undo.restore });
    } catch {
      out = { code: "network" };
    }
    const t = texts();
    if ("code" in out) return host.toast(plainToast(t.restoreError));
    host.toast(plainToast(t.restored));
    host.flash(out.transfer.sourceOperationId);
    host.refresh();
  }

  /**
   * A transfer deleted from the dialog (both sides are gone). One occurrence of a recurrence offers the undo; several at
   * once say how many went.
   */
  function transferDeleted(deletion?: TransferDeletion) {
    const t = texts();
    if (deletion && deletion.count > 1) host.toast(plainToast(t.occurrencesDeleted(deletion.count)));
    else if (deletion?.undo) {
      const undo = deletion.undo;
      host.toast(undoToast(t.deleted, t.undo, () => restoreTransfer(undo)));
    } else host.toast(plainToast(t.transferDeleted));
    host.refresh();
  }

  return { saved, remove, restore, transferSaved, transferDeleted };
}
