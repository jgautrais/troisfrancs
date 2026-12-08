import { expect, test } from "bun:test";
import { transferListFlow, type TransferFlowApi, type TransferFlowTexts } from "./transfer-flow";
import type { TransferRowFields } from "./transfer-row";
import type { ToastData } from "./toast";

const texts: TransferFlowTexts = { deleted: "deleted", undo: "undo", deleteError: "delete error", restored: "restored", restoreError: "restore error" };
const row: TransferRowFields & { transfer: { id: string; counterpartAccountId: string } } = {
  id: "o1", accountId: "a", accountName: "Courant", accountColor: "blue", amount: -5000, date: "2026-03-05", description: "Épargne", cleared: true,
  transfer: { id: "t1", counterpartAccountId: "b" }, merged: true,
};

function setup(api: Partial<TransferFlowApi> = {}) {
  const log: string[] = [];
  const toasts: ToastData[] = [];
  const calls: unknown[] = [];
  const flow = transferListFlow(
    { workspaceId: () => "w", toast: (t) => { toasts.push(t); log.push(`toast:${t.message}`); }, flash: (id) => log.push(`flash:${id}`), refresh: () => log.push("refresh") },
    () => texts,
    {
      createTransfer: async (_w, body) => { calls.push(["create", body]); return { transfer: { ...body, id: "t2", sourceOperationId: "s2", targetOperationId: "g2" } }; },
      deleteTransfer: async (_w, id) => { calls.push(["delete", id]); return null; },
      ...api,
    },
  );
  return { flow, log, toasts, calls };
}

test("deleting a transfer deletes it once, reloads and offers the undo; the undo creates the whole transfer again", async () => {
  const { flow, log, toasts, calls } = setup();
  await flow.remove(row);
  expect(log).toEqual(["refresh", "toast:deleted"]);
  expect(toasts[0].action?.label).toBe("undo");
  toasts[0].action!.run();
  await Bun.sleep(5);
  expect(calls).toEqual([
    ["delete", "t1"],
    ["create", { sourceAccountId: "a", targetAccountId: "b", amount: 5000, date: "2026-03-05", description: "Épargne", cleared: true }],
  ]);
  expect(log.slice(2)).toEqual(["toast:restored", "flash:s2", "refresh"]);
});

test("a failed deletion only shows the error; a transfer already gone counts as deleted", async () => {
  const failing = setup({ deleteTransfer: async () => "network" });
  await failing.flow.remove(row);
  expect(failing.log).toEqual(["toast:delete error"]);
  const gone = setup({ deleteTransfer: async () => "transfer_not_found" });
  await gone.flow.remove(row);
  expect(gone.log).toEqual(["refresh", "toast:deleted"]);
});

test("an undo that fails says so and reloads nothing", async () => {
  const { flow, log, toasts } = setup({ createTransfer: async () => ({ code: "account_not_found" }) });
  await flow.remove(row);
  toasts[0].action!.run();
  await Bun.sleep(5);
  expect(log.slice(2)).toEqual(["toast:restore error"]);
});
