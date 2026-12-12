import { describe, expect, test } from "bun:test";
import { dialogStart } from "./dialog-start";
import type { TransferValues } from "./transfer-form";

const base = { today: "2026-12-11", accountId: "a1", transferSourceId: "a2" };

describe("dialogStart", () => {
  test("a new item starts today, on the account of the page, and a transfer on its source", () => {
    const s = dialogStart(base);
    expect(s.operation).toMatchObject({ date: "2026-12-11", accountId: "a1", amount: null });
    expect(s.transfer).toMatchObject({ date: "2026-12-11", sourceId: "a2", targetId: "" });
  });

  test("an existing transfer lends its shared fields to the operation form, unsigned", () => {
    const transfer = { id: "t1", date: "2026-11-02", description: "Épargne", sourceAccountId: "a2", targetAccountId: "a3", amount: 5000, cleared: true, estimated: true } as unknown as TransferValues;
    const s = dialogStart({ ...base, transfer });
    expect(s.operation).toMatchObject({ date: "2026-11-02", description: "Épargne", amount: 5000, negative: false, cleared: true, estimated: true, accountId: "a1" });
    expect(s.transfer).toMatchObject({ sourceId: "a2", targetId: "a3" });
  });
});
