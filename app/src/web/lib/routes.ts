import type { WorkspaceList, WorkspaceSummary } from "./api";

export type Route =
  | { page: "profile" }
  /** Workspace management (page built separately): outside any workspace. */
  | { page: "workspaces" }
  /** `/`, and any address the app does not know: leads to a workspace. */
  | { page: "root" }
  | { page: "workspace"; workspaceId: string };

/** The page an address shows. Matching ignores a trailing slash, like the server. */
export function parseRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/profile") return { page: "profile" };
  if (path === "/workspaces") return { page: "workspaces" };
  const workspace = /^\/w\/([^/]+)$/.exec(path);
  if (workspace) return { page: "workspace", workspaceId: decodeURIComponent(workspace[1]) };
  return { page: "root" };
}

export const workspacePath = (id: string) => `/w/${encodeURIComponent(id)}`;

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
