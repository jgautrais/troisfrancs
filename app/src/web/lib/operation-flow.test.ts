import { expect, test } from "bun:test";
import { operationFlow, type FlowApi, type FlowTexts } from "./operation-flow";
import type { OperationValues } from "./operation-form";
import type { ToastData } from "./toast";

const texts: FlowTexts = {
  saved: "saved", deleted: "deleted", undo: "undo", deleteError: "delete error", restored: "restored",
  restoredNoCategory: "no category", restoredNoSubcategory: "no subcategory", restoreError: "restore error",
};
const op: OperationValues = { id: "o1", accountId: "a1", amount: -500, date: "2026-12-01", description: "Pain", cleared: false, categoryId: "c1", subcategoryId: "s1" };

function setup(api: Partial<FlowApi> = {}) {
  const log: string[] = [];
  const toasts: ToastData[] = [];
  const flow = operationFlow(
    { workspaceId: () => "w", toast: (t) => { toasts.push(t); log.push(`toast:${t.message}`); }, flash: (id) => log.push(`flash:${id}`), refresh: () => log.push("refresh"), categoriesChanged: () => log.push("categories") },
    () => texts,
    { createOperation: async () => ({ operation: { ...op, id: "new" } }), deleteOperation: async () => null, ...api },
  );
  return { flow, log, toasts };
}

test("a save shows the toast, flashes the row and reloads", () => {
  const { flow, log } = setup();
  flow.saved(op);
  expect(log).toEqual(["toast:saved", "flash:o1", "refresh"]);
});

test("a delete reloads and offers the undo; the undo flashes the new id", async () => {
  const { flow, log, toasts } = setup();
  await flow.remove(op);
  expect(log).toEqual(["refresh", "toast:deleted"]);
  toasts[0].action!.run();
  await Bun.sleep(5);
  expect(log.slice(2)).toEqual(["toast:restored", "flash:new", "refresh"]);
});

test("a failed delete only shows the error, a missing operation counts as deleted", async () => {
  const failed = setup({ deleteOperation: async () => "boom" });
  await failed.flow.remove(op);
  expect(failed.log).toEqual(["toast:delete error"]);
  const missing = setup({ deleteOperation: async () => "operation_not_found" });
  await missing.flow.remove(op);
  expect(missing.log).toEqual(["refresh", "toast:deleted"]);
});

test("the undo retries without a category that is gone", async () => {
  const bodies: unknown[] = [];
  const { flow, log } = setup({
    createOperation: async (_w, body) => {
      bodies.push(body);
      return bodies.length === 1 ? { code: "category_gone" } : { operation: { ...op, id: "new" } };
    },
  });
  await flow.restore(op);
  expect(bodies.length).toBe(2);
  expect(log).toEqual(["toast:no category", "categories", "flash:new", "refresh"]);
});

test("a failed undo shows the error and reloads nothing", async () => {
  const { flow, log } = setup({ createOperation: async () => ({ code: "network" }) });
  await flow.restore(op);
  expect(log).toEqual(["toast:restore error"]);
});
