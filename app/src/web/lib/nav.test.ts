import { describe, expect, test } from "bun:test";
import { currentNavKey, navPath, twinPath } from "./nav";
import { parseRoute } from "./routes";

const route = parseRoute;

describe("the page a workspace switch leads to", () => {
  test.each([
    ["/w/a", "/w/b"],
    ["/w/a/operations", "/w/b/operations"],
    ["/w/a/accounts", "/w/b/accounts"],
    ["/w/a/accounts/x1", "/w/b/accounts"],
    ["/w/a/recurrences", "/w/b/recurrences"],
    ["/w/a/budgets", "/w/b/budgets"],
    ["/w/a/categories", "/w/b/categories"],
    ["/w/a/payees", "/w/b/payees"],
    ["/", "/w/b"],
  ])("from %s to %s", (from, to) => {
    expect(twinPath(route(from), "b")).toBe(to);
  });

  test.each(["/settings", "/settings/preferences", "/settings/workspaces", "/settings/security", "/settings/about"])("stays on %s", (from) => {
    expect(twinPath(route(from), "b")).toBeNull();
  });

  test("from a workspace that was not found, to the home page of the chosen one", () => {
    expect(twinPath(route("/w/gone/budgets"), "b", false)).toBe("/w/b");
  });

  test("escapes the id", () => {
    expect(twinPath(route("/w/a/payees"), "b c")).toBe("/w/b%20c/payees");
  });
});

describe("the navigation entry of a page", () => {
  test.each([
    ["/w/a", "home"],
    ["/w/a/operations", "operations"],
    ["/w/a/accounts", "accounts"],
    ["/w/a/accounts/x1", "accounts"],
    ["/w/a/recurrences", "recurrences"],
    ["/w/a/budgets", "budgets"],
    ["/w/a/categories", "categories"],
    ["/w/a/payees", "payees"],
    ["/settings", "settings"],
    ["/settings/security", "settings"],
  ] as const)("%s is %s", (path, key) => {
    expect(currentNavKey(route(path))).toBe(key);
  });

  test("an unknown address has none", () => {
    expect(currentNavKey(route("/nowhere"))).toBeNull();
  });

  test("each entry has its address in a workspace", () => {
    expect((["home", "operations", "accounts", "recurrences", "budgets", "categories", "payees", "settings"] as const).map((key) => navPath(key, "a"))).toEqual(
      ["/w/a", "/w/a/operations", "/w/a/accounts", "/w/a/recurrences", "/w/a/budgets", "/w/a/categories", "/w/a/payees", "/settings"],
    );
  });
});
