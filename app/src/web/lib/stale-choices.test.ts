import { afterEach, expect, test } from "bun:test";
import { NOT_FILED, type Filing } from "./category-manage";
import { StaleChoices } from "./stale-choices";

const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));

const filed: Filing = { categoryId: "food", subcategoryId: null };

test("a payee the server no longer has takes with it the category it had filled, not one chosen by hand", async () => {
  globalThis.fetch = (async () => Response.json({ payees: [], noPayeeCount: 0 })) as unknown as typeof fetch;
  for (const [drop, auto] of [["payee", true], ["payee-if-gone", true], ["payee", false]] as const) {
    const fields = { filing: filed, payeeId: "p1" as string | null, filingAuto: auto as boolean, filled: null as "filled" | "emptied" | null };
    await new StaleChoices("w", fields, () => {}, () => {}).drop([drop], "payee_gone");
    expect(fields).toEqual({ filing: auto ? NOT_FILED : filed, payeeId: null, filingAuto: false, filled: auto ? "emptied" : null });
  }
});
