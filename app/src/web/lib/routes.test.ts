import { expect, test } from "bun:test";
import { accountPath, accountsPath, categoriesPath, operationsPath, homeWorkspace, openWorkspace, parseRoute, payeesPath, recurrencesPath, budgetsPath, settingsPath, workspacePath } from "./routes";

const list = (lastWorkspaceId: string | null) => ({
  workspaces: [
    { id: "idPersonnel1", name: "Personnel", color: "blue" },
    { id: "idAssociation", name: "association", color: "ochre" },
  ],
  lastWorkspaceId,
});

test("addresses map to pages", () => {
  expect(parseRoute("/w/abc123")).toEqual({ page: "workspace", workspaceId: "abc123" });
  expect(parseRoute("/w/abc123/")).toEqual({ page: "workspace", workspaceId: "abc123" });
  expect(parseRoute("/")).toEqual({ page: "root" });
  expect(parseRoute("/nowhere")).toEqual({ page: "root" });
  expect(parseRoute("/w/")).toEqual({ page: "root" });
  expect(workspacePath("abc")).toBe("/w/abc");
});

test("Settings have one address per section, and one without", () => {
  expect(parseRoute("/settings")).toEqual({ page: "settings", section: null });
  expect(parseRoute("/settings/")).toEqual({ page: "settings", section: null });
  for (const section of ["preferences", "workspaces", "security", "about"] as const) {
    expect(parseRoute(`/settings/${section}`)).toEqual({ page: "settings", section });
    expect(parseRoute(`/settings/${section}/`)).toEqual({ page: "settings", section });
    expect(settingsPath(section)).toBe(`/settings/${section}`);
  }
  // An unknown section is an unknown address; the former pages are redirected by the server.
  for (const path of ["/settings/foo", "/settings/about/x", "/profile", "/workspaces"]) expect(parseRoute(path)).toEqual({ page: "root" });
});

test("the root leads to the last used workspace, else the first alphabetically without case", () => {
  expect(homeWorkspace(list(null))?.id).toBe("idAssociation");
  expect(homeWorkspace(list("idPersonnel1"))?.id).toBe("idPersonnel1");
  expect(homeWorkspace(list("deleted"))?.id).toBe("idAssociation");
  expect(homeWorkspace({ workspaces: [], lastWorkspaceId: null })).toBeNull();
});

test("an unknown workspace is not found, and the last used one is only written when it changes", () => {
  expect(openWorkspace(list(null), "nope")).toEqual({ workspace: null, remember: false });
  expect(openWorkspace(list(null), "idPersonnel1").remember).toBe(true);
  expect(openWorkspace(list("idPersonnel1"), "idPersonnel1").remember).toBe(false);
});

test("an address with a broken percent escape is an unknown workspace, not an error", () => {
  for (const path of ["/w/%E0", "/w/%", "/w/%E0%A4%A"]) {
    const route = parseRoute(path);
    expect(route.page).toBe("workspace");
    expect(openWorkspace(list(null), route.page === "workspace" ? route.workspaceId : "").workspace).toBeNull();
  }
});

test("the page of an account sits under its workspace", () => {
  expect(accountPath("ws1", "acc 2")).toBe("/w/ws1/accounts/acc%202");
});

test("an account address names the workspace and the account", () => {
  expect(parseRoute("/w/ws1/accounts/acc9")).toEqual({ page: "account", workspaceId: "ws1", accountId: "acc9" });
  expect(parseRoute("/w/ws1/accounts/acc9/")).toEqual({ page: "account", workspaceId: "ws1", accountId: "acc9" });
  expect(parseRoute("/w/ws1/accounts/%E0")).toEqual({ page: "account", workspaceId: "ws1", accountId: "%E0" });
  expect(accountPath("ws 1", "a/b")).toBe("/w/ws%201/accounts/a%2Fb");
});

test("the categories page sits under its workspace", () => {
  expect(categoriesPath("ws 1")).toBe("/w/ws%201/categories");
  expect(parseRoute("/w/ws1/categories")).toEqual({ page: "categories", workspaceId: "ws1" });
  expect(parseRoute("/w/ws1/categories/")).toEqual({ page: "categories", workspaceId: "ws1" });
  expect(parseRoute("/w/ws%201/categories")).toEqual({ page: "categories", workspaceId: "ws 1" });
  expect(parseRoute("/w/ws1/categories/x")).toEqual({ page: "root" });
});

test("the payees page sits under its workspace", () => {
  expect(payeesPath("ws 1")).toBe("/w/ws%201/payees");
  expect(parseRoute("/w/ws1/payees")).toEqual({ page: "payees", workspaceId: "ws1" });
  expect(parseRoute("/w/ws1/payees/")).toEqual({ page: "payees", workspaceId: "ws1" });
  expect(parseRoute("/w/ws%201/payees")).toEqual({ page: "payees", workspaceId: "ws 1" });
  expect(parseRoute("/w/ws1/payees/x")).toEqual({ page: "root" });
});

test("the page of all the operations of a workspace", () => {
  expect(parseRoute("/w/abc123/operations")).toEqual({ page: "operations", workspaceId: "abc123" });
  expect(parseRoute("/w/abc123/operations/")).toEqual({ page: "operations", workspaceId: "abc123" });
  expect(parseRoute("/w/abc123/operations/x")).toEqual({ page: "root" });
  expect(operationsPath("abc 1")).toBe("/w/abc%201/operations");
});

test("the Budgets page sits under its workspace", () => {
  expect(budgetsPath("ws 1")).toBe("/w/ws%201/budgets");
  expect(parseRoute("/w/ws1/budgets")).toEqual({ page: "budgets", workspaceId: "ws1" });
  expect(parseRoute("/w/ws1/budgets/")).toEqual({ page: "budgets", workspaceId: "ws1" });
  expect(parseRoute("/w/ws1/budgets/x")).toEqual({ page: "root" });
});

test("the recurrences page sits under its workspace", () => {
  expect(recurrencesPath("ws 1")).toBe("/w/ws%201/recurrences");
  expect(parseRoute("/w/ws1/recurrences")).toEqual({ page: "recurrences", workspaceId: "ws1" });
  expect(parseRoute("/w/ws1/recurrences/")).toEqual({ page: "recurrences", workspaceId: "ws1" });
  expect(parseRoute("/w/ws%201/recurrences")).toEqual({ page: "recurrences", workspaceId: "ws 1" });
  expect(parseRoute("/w/ws1/recurrences/x")).toEqual({ page: "root" });
});

test("the accounts management page coexists with the page of one account", () => {
  expect(parseRoute("/w/abc/accounts")).toEqual({ page: "accounts", workspaceId: "abc" });
  expect(parseRoute("/w/abc/accounts/")).toEqual({ page: "accounts", workspaceId: "abc" });
  expect(parseRoute("/w/abc/accounts/acc1")).toEqual({ page: "account", workspaceId: "abc", accountId: "acc1" });
  expect(parseRoute("/w/a%20b/accounts")).toEqual({ page: "accounts", workspaceId: "a b" });
  expect(accountsPath("abc")).toBe("/w/abc/accounts");
  expect(accountsPath("a b")).toBe("/w/a%20b/accounts");
});

test("the selection parameter does not change the route", () => {
  // `parseRoute` reads the pathname only: `?a=<id>` and `?p=<id>` are read by the pages.
  expect(parseRoute(new URL("http://x/w/abc/accounts?a=acc1").pathname)).toEqual({ page: "accounts", workspaceId: "abc" });
  expect(parseRoute(new URL("http://x/w/abc/payees?p=pay1").pathname)).toEqual({ page: "payees", workspaceId: "abc" });
});
