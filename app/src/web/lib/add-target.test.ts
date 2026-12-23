import { describe, expect, test } from "bun:test";
import { addTarget } from "./add-target";

const account = (id: string, name: string, currency = "EUR") => ({ id, name, currency, color: "blue", openingBalance: 0 });
// As the server lists them: not the order of the names.
const accounts = [account("a1", "Zeta"), account("a2", "alpha"), account("a3", "Voyage", "USD")];
const today = "2026-05-10";

describe("addTarget", () => {
  test("the page of an Account: that Account, also as the source of a transfer", () => {
    expect(addTarget({ page: "account", workspaceId: "w", accountId: "a3" }, "", accounts, today)).toEqual({ accountId: "a3", transferSourceId: "a3" });
  });

  test("the page of an Account that is gone: the first as listed, no source", () => {
    expect(addTarget({ page: "account", workspaceId: "w", accountId: "nope" }, "", accounts, today)).toEqual({ accountId: "a2", transferSourceId: "" });
  });

  test("the Operations page: the first Account filtered on, no source", () => {
    expect(addTarget({ page: "operations", workspaceId: "w" }, "?account=a3&account=a1&page=2", accounts, today)).toEqual({ accountId: "a3", transferSourceId: "" });
  });

  test("the Operations page without an Account filter: the first of the chosen Currency", () => {
    expect(addTarget({ page: "operations", workspaceId: "w" }, "?currency=USD", accounts, today).accountId).toBe("a3");
    expect(addTarget({ page: "operations", workspaceId: "w" }, "", accounts, today).accountId).toBe("a1");
  });

  test("the Operations page ignores an Account of the address that does not exist", () => {
    expect(addTarget({ page: "operations", workspaceId: "w" }, "?account=nope", accounts, today).accountId).toBe("a1");
  });

  test("any other page: the first in display order, no source", () => {
    for (const route of [{ page: "workspace", workspaceId: "w" }, { page: "budgets", workspaceId: "w" }, { page: "settings", section: null }] as const) {
      expect(addTarget(route, "?account=a3", accounts, today)).toEqual({ accountId: "a2", transferSourceId: "" });
    }
  });
});
