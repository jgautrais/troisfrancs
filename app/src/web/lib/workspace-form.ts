import type { WorkspaceSummary } from "./api";

export const NAME_MAX = 40;
export const WORKSPACES_MAX = 20;

/** The palette, in order; keys match `--swatch-*` and the `swatch_*` messages. */
export const SWATCH_KEYS = ["blue", "teal", "ochre", "plum", "violet", "olive", "brick", "slate"] as const;
export type SwatchKey = (typeof SWATCH_KEYS)[number];

export type NameErrorKey = "workspace_error_empty" | "workspace_error_too_long" | "workspace_error_taken";

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Why a name cannot be used, or null. `ownId` is the workspace being renamed (it may keep its own name, case changes included). */
export function validateName(name: string, workspaces: WorkspaceSummary[], ownId?: string): NameErrorKey | null {
  const clean = name.trim();
  if (clean.length === 0) return "workspace_error_empty";
  if (clean.length > NAME_MAX) return "workspace_error_too_long";
  if (workspaces.some((w) => w.id !== ownId && sameName(w.name, clean))) return "workspace_error_taken";
  return null;
}

export const limitReached = (workspaces: WorkspaceSummary[]) => workspaces.length >= WORKSPACES_MAX;

/** The first swatch, in palette order, that no workspace uses; the first one when all are used (like the server). */
export function firstUnusedSwatch(workspaces: WorkspaceSummary[]): SwatchKey {
  return SWATCH_KEYS.find((key) => !workspaces.some((w) => w.color === key)) ?? SWATCH_KEYS[0];
}

/** The delete confirmation: the typed name must equal the workspace name (surrounding spaces and case ignored: a user's workspace names are unique without case). */
export const confirmationMatches = (typed: string, name: string) => typed.trim().toLowerCase() === name.toLowerCase();

/** Message key for an error code returned by `/api/workspaces`. */
export function workspaceErrorKey(code: string | undefined) {
  switch (code) {
    case "invalid_name":
      return "workspace_error_too_long";
    case "name_taken":
      return "workspace_error_taken";
    case "limit_reached":
      return "workspace_error_limit";
    case "last_workspace":
      return "workspace_error_last";
    case "name_mismatch":
      return "workspace_error_mismatch";
    case "workspace_not_found":
      return "workspace_error_gone";
    default:
      return "error_generic";
  }
}
