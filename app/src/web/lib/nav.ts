/** The entries of the navigation, whatever draws them (side menu, bottom bar): their addresses, the current one, the same page elsewhere. */
import { accountsPath, budgetsPath, categoriesPath, operationsPath, payeesPath, recurrencesPath, workspacePath, type Route } from "./routes";

/** The pages of the "Manage" group, in order; each shows how many things it holds. */
export const MANAGE_KEYS = ["accounts", "recurrences", "budgets", "categories", "payees"] as const;
export type ManageKey = (typeof MANAGE_KEYS)[number];
export type NavKey = "home" | "operations" | ManageKey | "settings";

/** Null until known. */
export type NavCounts = Record<ManageKey, number | null>;
export const noCounts = (): NavCounts => ({ accounts: null, recurrences: null, budgets: null, categories: null, payees: null });

const PATHS: Record<NavKey, (workspaceId: string) => string> = {
  home: workspacePath,
  operations: operationsPath,
  accounts: accountsPath,
  recurrences: recurrencesPath,
  budgets: budgetsPath,
  categories: categoriesPath,
  payees: payeesPath,
  settings: () => "/settings",
};

export const navPath = (key: NavKey, workspaceId: string) => PATHS[key](workspaceId);

/** The entry a page belongs to: the page of one account belongs to Accounts, every section to Settings. */
export function currentNavKey(route: Route): NavKey | null {
  switch (route.page) {
    case "root":
      return null;
    case "workspace":
      return "home";
    case "account":
      return "accounts";
    default:
      return route.page;
  }
}

/**
 * Where choosing another workspace leads: the same page there, without the address parameters (they name accounts and
 * categories of the first one). Null on Settings, which belong to no workspace: the page stays. From a workspace that
 * was not found, the home page of the chosen one.
 */
export function twinPath(route: Route, workspaceId: string, found = true): string | null {
  const key = currentNavKey(route);
  if (key === "settings") return null;
  return navPath(found && key ? key : "home", workspaceId);
}
