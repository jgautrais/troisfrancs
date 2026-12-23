import { describe, expect, test } from "bun:test";
import { budgetsState, type Count } from "./budgets-empty";

const state = (input: Partial<{ shown: number; budgets: Count; accounts: Count; categories: Count }> = {}) =>
  budgetsState({ shown: 0, budgets: 0, accounts: 1, categories: 1, ...input });

describe("budgetsState", () => {
  test("Budgets to show win over everything else: nothing else is needed", () => {
    expect(state({ shown: 2, budgets: null, accounts: null, categories: null })).toBe("active");
    expect(state({ shown: 1, budgets: "error", accounts: "error", categories: "error" })).toBe("active");
  });

  test("Budgets but none to show: idle, whatever the accounts and categories are", () => {
    expect(state({ budgets: 1 })).toBe("idle");
    expect(state({ budgets: 3, accounts: null, categories: 0 })).toBe("idle");
  });

  test("no Budget: the first missing prerequisite, the account before the category", () => {
    expect(state({ accounts: 0, categories: 0 })).toBe("no-account");
    expect(state({ accounts: 0 })).toBe("no-account");
    expect(state({ categories: 0 })).toBe("no-category");
    expect(state()).toBe("ready");
  });

  test("a list not loaded or in error never passes for an empty one", () => {
    expect(state({ budgets: null })).toBe("loading");
    expect(state({ budgets: "error" })).toBe("error");
    expect(state({ accounts: null })).toBe("loading");
    expect(state({ accounts: "error" })).toBe("error");
    expect(state({ accounts: null, categories: 0 })).toBe("loading");
    expect(state({ categories: null })).toBe("loading");
    expect(state({ categories: "error" })).toBe("error");
  });

  test("without an account, the categories do not matter", () => {
    expect(state({ accounts: 0, categories: null })).toBe("no-account");
  });
});
