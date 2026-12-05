import { createOperation, deleteOperation } from "./operations-api";
import { restorePayload, withoutGoneLevel, type OperationValues } from "./operation-form";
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
  restoreError: string;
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
}

export interface FlowApi {
  createOperation: typeof createOperation;
  deleteOperation: typeof deleteOperation;
}

/**
 * Save, delete and undo of an operation edited in `OperationDialog`: the same on the account page and on the home page.
 * The undo creates the operation again (the server gives it a new identity); when its category or subcategory was
 * deleted meanwhile (422), it comes back without that level, and the message says so.
 */
export function operationFlow(host: FlowHost, texts: () => FlowTexts, api: FlowApi = { createOperation, deleteOperation }) {
  function saved(operation: OperationValues) {
    host.toast(plainToast(texts().saved));
    host.flash(operation.id);
    host.refresh();
  }

  async function restore(operation: OperationValues) {
    let body: ReturnType<typeof restorePayload> = restorePayload(operation);
    let dropped: "category" | "subcategory" | null = null;
    let out: Awaited<ReturnType<typeof createOperation>>;
    for (let attempt = 0; ; attempt++) {
      try {
        out = await api.createOperation(host.workspaceId(), body);
      } catch {
        out = { code: "network" };
      }
      const retry = "code" in out && attempt < 2 ? withoutGoneLevel(body, out.code) : null;
      if (!retry) break;
      body = retry.body;
      dropped = dropped === "category" || retry.dropped === "category" ? "category" : "subcategory";
    }
    const t = texts();
    if ("code" in out) {
      host.toast(plainToast(t.restoreError));
      return;
    }
    host.toast(plainToast(dropped === "category" ? t.restoredNoCategory : dropped === "subcategory" ? t.restoredNoSubcategory : t.restored));
    if (dropped) host.categoriesChanged?.();
    host.flash(out.operation.id);
    host.refresh();
  }

  async function remove(operation: OperationValues) {
    let code: string | null;
    try {
      code = await api.deleteOperation(host.workspaceId(), operation.id);
    } catch {
      code = "network";
    }
    const t = texts();
    if (code && code !== "operation_not_found") {
      host.toast(plainToast(t.deleteError));
      return;
    }
    host.refresh();
    host.toast(undoToast(t.deleted, t.undo, () => restore(operation)));
  }

  return { saved, remove, restore };
}
