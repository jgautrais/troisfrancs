import { plainToast, undoToast } from "./toast";
import type { FlowHost } from "./operation-flow";
import { transferBodyOfRow, type TransferRowFields } from "./transfer-row";
import { createTransfer, deleteTransfer } from "./transfers-api";

/** The sentences of the deletion of a transfer from a list. */
export interface TransferFlowTexts {
  deleted: string;
  undo: string;
  deleteError: string;
  restored: string;
  restoreError: string;
}

export interface TransferFlowApi {
  createTransfer: typeof createTransfer;
  deleteTransfer: typeof deleteTransfer;
}

type TransferRow = TransferRowFields & { transfer: { id: string; counterpartAccountId: string } };

/**
 * Deletion of a transfer from a list (both sides go) and its undo, which creates the transfer again (the server gives it
 * new identities). Editing and creating are the job of the transfer dialog.
 */
export function transferListFlow(host: FlowHost, texts: () => TransferFlowTexts, api: TransferFlowApi = { createTransfer, deleteTransfer }) {
  async function restore(row: TransferRow) {
    let out: Awaited<ReturnType<typeof createTransfer>>;
    try {
      out = await api.createTransfer(host.workspaceId(), transferBodyOfRow(row));
    } catch {
      out = { code: "network" };
    }
    if ("code" in out) {
      host.toast(plainToast(texts().restoreError));
      return;
    }
    host.toast(plainToast(texts().restored));
    host.flash(out.transfer.sourceOperationId);
    host.refresh();
  }

  async function remove(row: TransferRow) {
    let code: string | null;
    try {
      code = await api.deleteTransfer(host.workspaceId(), row.transfer.id);
    } catch {
      code = "network";
    }
    const t = texts();
    if (code && code !== "transfer_not_found") {
      host.toast(plainToast(t.deleteError));
      return;
    }
    host.refresh();
    host.toast(undoToast(t.deleted, t.undo, () => restore(row)));
  }

  return { remove, restore };
}
