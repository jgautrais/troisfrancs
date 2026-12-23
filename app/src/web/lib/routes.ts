import type { WorkspaceList, WorkspaceSummary } from "./api";

export type Route =
  /** Outside any workspace. `section` is null at `/settings`: the list of sections, with the preferences beside it on a wide screen. */
  | { page: "settings"; section: SettingsSection | null }
  /** `/`, and any address the app does not know: leads to a workspace. */
  | { page: "root" }
  | { page: "workspace"; workspaceId: string }
  | { page: "account"; workspaceId: string; accountId: string }
  /** The accounts management page (`?a=<id>` selects one); `/accounts/<id>` is the page of one account. */
  | { page: "accounts"; workspaceId: string }
  | { page: "categories"; workspaceId: string }
  | { page: "payees"; workspaceId: string }
  | { page: "recurrences"; workspaceId: string }
  | { page: "budgets"; workspaceId: string }
  /** All the operations of the workspace, every account. */
  | { page: "operations"; workspaceId: string };

export const SETTINGS_SECTIONS = ["preferences", "workspaces", "security", "about"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** A malformed escape (`%E0`) cannot name a workspace: keep the raw text, which matches none, so the page says not found. */
function decodeId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** The page an address shows. Matching ignores a trailing slash, like the server. */
export function parseRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/settings") return { page: "settings", section: null };
  const section = SETTINGS_SECTIONS.find((key) => path === settingsPath(key));
  if (section) return { page: "settings", section };
  const workspace = /^\/w\/([^/]+)$/.exec(path);
  if (workspace) return { page: "workspace", workspaceId: decodeId(workspace[1]) };
  const account = /^\/w\/([^/]+)\/accounts\/([^/]+)$/.exec(path);
  if (account) return { page: "account", workspaceId: decodeId(account[1]), accountId: decodeId(account[2]) };
  const accounts = /^\/w\/([^/]+)\/accounts$/.exec(path);
  if (accounts) return { page: "accounts", workspaceId: decodeId(accounts[1]) };
  const categories = /^\/w\/([^/]+)\/categories$/.exec(path);
  if (categories) return { page: "categories", workspaceId: decodeId(categories[1]) };
  const payees = /^\/w\/([^/]+)\/payees$/.exec(path);
  if (payees) return { page: "payees", workspaceId: decodeId(payees[1]) };
  const recurrences = /^\/w\/([^/]+)\/recurrences$/.exec(path);
  if (recurrences) return { page: "recurrences", workspaceId: decodeId(recurrences[1]) };
  const budgets = /^\/w\/([^/]+)\/budgets$/.exec(path);
  if (budgets) return { page: "budgets", workspaceId: decodeId(budgets[1]) };
  const operations = /^\/w\/([^/]+)\/operations$/.exec(path);
  if (operations) return { page: "operations", workspaceId: decodeId(operations[1]) };
  return { page: "root" };
}

export const settingsPath = (section: SettingsSection) => `/settings/${section}`;

export const workspacePath = (id: string) => `/w/${encodeURIComponent(id)}`;

/** The page of one account of a workspace. */
export const accountPath = (workspaceId: string, accountId: string) =>
  `${workspacePath(workspaceId)}/accounts/${encodeURIComponent(accountId)}`;

/** The accounts management page of a workspace. */
export const accountsPath = (workspaceId: string) => `${workspacePath(workspaceId)}/accounts`;

/** The categories management page of a workspace. */
export const categoriesPath = (workspaceId: string) => `${workspacePath(workspaceId)}/categories`;

/** The payees management page of a workspace. */
export const payeesPath = (workspaceId: string) => `${workspacePath(workspaceId)}/payees`;

/** The recurrences page of a workspace. */
export const recurrencesPath = (workspaceId: string) => `${workspacePath(workspaceId)}/recurrences`;

/** The Budgets page of a workspace. */
export const budgetsPath = (workspaceId: string) => `${workspacePath(workspaceId)}/budgets`;

/** The page of all the operations of a workspace. */
export const operationsPath = (workspaceId: string) => `${workspacePath(workspaceId)}/operations`;

const collator = new Intl.Collator("en", { sensitivity: "base" });

/** Where `/` leads: the last used workspace if it still exists, else the first in alphabetical order (case ignored). */
export function homeWorkspace({ workspaces, lastWorkspaceId }: WorkspaceList): WorkspaceSummary | null {
  const last = workspaces.find((w) => w.id === lastWorkspaceId);
  if (last) return last;
  return [...workspaces].sort((a, b) => collator.compare(a.name, b.name))[0] ?? null;
}

/** The workspace to show for an address, and whether it must be saved as the last used one. */
export function openWorkspace(list: WorkspaceList, id: string) {
  const workspace = list.workspaces.find((w) => w.id === id) ?? null;
  return { workspace, remember: !!workspace && list.lastWorkspaceId !== id };
}
