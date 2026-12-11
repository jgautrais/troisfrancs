import { expect, test } from "bun:test";
import { operationFlow, type FlowApi, type FlowTexts } from "./operation-flow";
import type { OperationValues } from "./operation-form";
import type { ToastData } from "./toast";

const texts: FlowTexts = {
  saved: "saved", deleted: "deleted", undo: "undo", deleteError: "delete error", restored: "restored",
  restoredNoCategory: "no category", restoredNoSubcategory: "no subcategory", restoredNoPayee: "no payee", restoredNoPayeeNamed: "no payee, named", restoredNoPayeeCategory: "no payee nor category",
  restoredNoPayeeSubcategory: "no payee nor subcategory", restoredNoPayeeNamedCategory: "no payee nor category, named",
  restoredNoPayeeNamedSubcategory: "no payee nor subcategory, named", restoreError: "restore error", transferSaved: "transfer saved", transferDeleted: "transfer deleted", repeatCreated: (n) => `repeat ${n}`, occurrencesDeleted: (n) => `${n} occurrences deleted`, seeRecurrences: "see all",
};
const op: OperationValues = { id: "o1", accountId: "a1", amount: -500, date: "2026-12-01", description: "Pain", cleared: false, categoryId: "c1", subcategoryId: "s1", payeeId: null, payeeName: null };

function setup(api: Partial<FlowApi> = {}) {
  const log: string[] = [];
  const toasts: ToastData[] = [];
  const flow = operationFlow(
    { workspaceId: () => "w", toast: (t) => { toasts.push(t); log.push(`toast:${t.message}`); }, flash: (id) => log.push(`flash:${id}`), refresh: () => log.push("refresh"), navigate: (path) => log.push(`go:${path}`), categoriesChanged: () => log.push("categories"), payeesChanged: () => log.push("payees") },
    () => texts,
    { createOperation: async () => ({ operation: { ...op, id: "new" } }), deleteOperation: async () => null, deleteOccurrence: async () => ({ deleted: 1, detached: 0 }), ...api },
  );
  return { flow, log, toasts };
}

test("a save shows the toast, flashes the row and reloads", () => {
  const { flow, log } = setup();
  flow.saved(op);
  expect(log).toEqual(["toast:saved", "flash:o1", "refresh"]);
});

test("a save that created a recurrence says how many occurrences it made", () => {
  const { flow, log } = setup();
  flow.saved(op, true, 12);
  expect(log).toEqual(["toast:repeat 12", "flash:o1", "refresh"]);
});

test("a changed rule offers the list of recurrences in its toast, whose action goes to the page", () => {
  const { flow, log, toasts } = setup();
  flow.saved(op, false, undefined, "rule changed", true);
  expect(log).toEqual(["toast:rule changed", "flash:o1", "refresh"]);
  expect(toasts[0].action?.label).toBe("see all");
  toasts[0].action!.run();
  expect(log.at(-1)).toBe("go:/w/w/recurrences");
});

test("a save of one occurrence made an exception keeps a plain toast", () => {
  const { flow, toasts } = setup();
  flow.saved(op, false, undefined, "exception");
  expect(toasts[0].action).toBeUndefined();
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

test("the undo restores the payee, and sends it", async () => {
  const bodies: Record<string, unknown>[] = [];
  const { flow } = setup({ createOperation: async (_w, body) => { bodies.push(body); return { operation: { ...op, id: "new" } }; } });
  await flow.restore({ ...op, payeeId: "p1", payeeName: "Café du coin" });
  expect(bodies[0]).toMatchObject({ payeeId: "p1", description: "Pain" });
});

test("the undo retries without a payee that is gone, and says so", async () => {
  const bodies: Record<string, unknown>[] = [];
  const { flow, log } = setup({
    createOperation: async (_w, body) => {
      bodies.push(body);
      return bodies.length === 1 ? { code: "payee_gone" } : { operation: { ...op, id: "new" } };
    },
  });
  await flow.restore({ ...op, description: "Pain", payeeId: "p1", payeeName: "Boulangerie" });
  expect(bodies[1]).not.toHaveProperty("payeeId");
  expect(bodies[1].description).toBe("Pain");
  expect(log).toEqual(["toast:no payee", "payees", "flash:new", "refresh"]);
});

test("without description, the payee's name becomes the label when the payee is gone", async () => {
  const bodies: Record<string, unknown>[] = [];
  const { flow, toasts } = setup({
    createOperation: async (_w, body) => {
      bodies.push(body);
      return bodies.length === 1 ? { code: "payee_gone" } : { operation: { ...op, id: "new" } };
    },
  });
  await flow.restore({ ...op, description: null, payeeId: "p1", payeeName: "Boulangerie" });
  expect(bodies[0].description).toBeNull();
  expect(bodies[1]).toMatchObject({ description: "Boulangerie" });
  expect(bodies[1]).not.toHaveProperty("payeeId");
  expect(toasts[0].message).toBe("no payee, named");
});

test("the undo says so when both the payee and a category level are gone, whatever order the server reports them", async () => {
  for (const [first, second, description, expected] of [
    ["payee_gone", "category_gone", "Pain", "no payee nor category"],
    ["category_gone", "payee_gone", "Pain", "no payee nor category"],
    ["payee_gone", "category_gone", null, "no payee nor category, named"],
    ["payee_gone", "subcategory_gone", "Pain", "no payee nor subcategory"],
    ["payee_gone", "subcategory_gone", null, "no payee nor subcategory, named"],
  ] as const) {
    const answers = [{ code: first }, { code: second }];
    const { flow, toasts } = setup({
      createOperation: async () => (answers.shift() as { code: string } | undefined) ?? { operation: { ...op, id: "new" } },
    });
    await flow.restore({ ...op, description, payeeId: "p1", payeeName: "Boulangerie" });
    expect(toasts[0].message).toBe(expected);
  }
});

const occ: OperationValues = { ...op, scheduleId: "sch1", slot: "2026-12-01", exception: true };

test("a save can bring its own message", () => {
  const { flow, log } = setup();
  flow.saved(op, false, undefined, "Occurrence saved: it no longer follows the recurrence.");
  expect(log).toEqual(["toast:Occurrence saved: it no longer follows the recurrence.", "flash:o1", "refresh"]);
});

test("deleting one occurrence skips its date, and the undo puts it back at its slot", async () => {
  const calls: unknown[][] = [];
  const bodies: Record<string, unknown>[] = [];
  const { flow, log, toasts } = setup({
    deleteOccurrence: async (...args) => { calls.push(args); return { deleted: 1, detached: 0 }; },
    createOperation: async (_w, body) => { bodies.push(body); return { operation: { ...op, id: "new" } }; },
  });
  await flow.remove(occ, { scope: "occurrence", today: "2026-12-10" });
  expect(calls).toEqual([["w", "o1", "occurrence", "2026-12-10"]]);
  expect(log).toEqual(["refresh", "toast:deleted"]);
  toasts[0].action!.run();
  await Bun.sleep(5);
  expect(bodies[0]).toMatchObject({ restore: { scheduleId: "sch1", slot: "2026-12-01", exception: true }, amount: -500 });
  expect(log.slice(2)).toEqual(["toast:restored", "flash:new", "refresh"]);
});

test("an occurrence deleted from the list, with no scope chosen, is the occurrence alone", async () => {
  const calls: unknown[][] = [];
  const { flow } = setup({ deleteOccurrence: async (...args) => { calls.push(args); return { deleted: 1, detached: 0 }; } });
  await flow.remove(occ);
  expect(calls[0].slice(2, 3)).toEqual(["occurrence"]);
});

test("deleting this occurrence and the following ones says how many went, with no undo", async () => {
  const { flow, log, toasts } = setup({ deleteOccurrence: async () => ({ deleted: 11, detached: 0 }) });
  await flow.remove(occ, { scope: "following", today: "2026-12-10" });
  expect(log).toEqual(["refresh", "toast:11 occurrences deleted"]);
  expect(toasts[0].action).toBeUndefined();
});

test("a failed scoped deletion only shows the error", async () => {
  const { flow, log } = setup({ deleteOccurrence: async () => ({ code: "scope_not_applicable" }) });
  await flow.remove(occ, { scope: "following", today: "2026-12-10" });
  expect(log).toEqual(["toast:delete error"]);
});

test("a saved transfer shows its toast, flashes its source side and reloads; a deleted one reloads", () => {
  const { flow, log } = setup();
  flow.transferSaved({ sourceOperationId: "s1" });
  expect(log).toEqual(["toast:transfer saved", "flash:s1", "refresh"]);
  flow.transferDeleted();
  expect(log.slice(3)).toEqual(["toast:transfer deleted", "refresh"]);
});

test("a transfer deleted from the dialog: one occurrence offers the undo that restores it at its slot, several say how many went", async () => {
  const calls: unknown[] = [];
  const { flow, log, toasts } = setup({ createTransfer: async (_w, body) => (calls.push(body), { transfer: { id: "t2", sourceAccountId: "a", targetAccountId: "b", amount: 5, date: "2026-12-01", description: null, cleared: false, sourceOperationId: "s2", targetOperationId: "g2" } }) });
  const body = { sourceAccountId: "a", targetAccountId: "b", amount: 5, date: "2026-12-01", description: null, cleared: false };
  flow.transferDeleted({ count: 1, undo: { body, restore: { scheduleId: "s", slot: "2026-12-01", exception: false } } });
  expect(log).toEqual(["toast:deleted", "refresh"]);
  toasts[0].action!.run();
  await Bun.sleep(5);
  expect(calls).toEqual([{ ...body, restore: { scheduleId: "s", slot: "2026-12-01", exception: false } }]);
  expect(log.slice(2)).toEqual(["toast:restored", "flash:s2", "refresh"]);
  flow.transferDeleted({ count: 4 });
  expect(log.at(-2)).toBe("toast:4 occurrences deleted");
  flow.transferSaved({ sourceOperationId: "s9" }, true, 12);
  expect(log.at(-3)).toBe("toast:repeat 12");
});

test("a changed rule of a transfer offers the list of recurrences, as for an operation", () => {
  const { flow, log, toasts } = setup();
  flow.transferSaved({ sourceOperationId: "s1" }, false, undefined, "rule updated", true);
  expect(log[0]).toBe("toast:rule updated");
  expect(toasts[0].action?.label).toBe("see all");
  toasts[0].action!.run();
  expect(log.some((l) => l.startsWith("go:") && l.endsWith("/recurrences"))).toBe(true);
});
