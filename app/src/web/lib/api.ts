import type { Account, AccountWithBalances, CurrencyTotal } from "./accounts";
import type { HomeOperation, Section } from "./dashboard";
import { listFailure } from "./open-sessions";
import type { OpenSession } from "../../shared/open-sessions";
import type { SessionIdle, SessionMax, SessionStatus } from "../../shared/session-limits";
import type { Preferences } from "./preferences";
import { localToday } from "./today";

/** Message catalog key for an error returned by the server. */
export type ErrorKey =
  | "error_invalid_token"
  | "error_setup_closed"
  | "error_invalid_name"
  | "error_invalid_email"
  | "error_invalid_password"
  | "error_invalid_credentials"
  | "error_signup_closed"
  | "error_password_login_disabled"
  | "error_email_taken"
  | "error_wrong_password"
  | "error_oidc_signup_closed"
  | "error_oidc_not_linked"
  | "error_too_many_attempts"
  | "error_generic";

const byCode: Record<string, ErrorKey> = {
  invalid_token: "error_invalid_token",
  setup_closed: "error_setup_closed",
  invalid_name: "error_invalid_name",
  invalid_email: "error_invalid_email",
  invalid_password: "error_invalid_password",
  signup_closed: "error_signup_closed",
  password_login_disabled: "error_password_login_disabled",
  USER_ALREADY_EXISTS: "error_email_taken",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "error_email_taken",
  INVALID_EMAIL: "error_invalid_email",
  INVALID_EMAIL_OR_PASSWORD: "error_invalid_credentials",
  INVALID_PASSWORD: "error_wrong_password",
  wrong_password: "error_wrong_password",
  PASSWORD_TOO_SHORT: "error_invalid_password",
  PASSWORD_TOO_LONG: "error_invalid_password",
};

/** Maps a failed response (status and JSON body) to a message key. */
export function errorKey(status: number, body: { error?: string; code?: string } | null): ErrorKey {
  if (status === 429) return "error_too_many_attempts";
  return byCode[body?.error ?? body?.code ?? ""] ?? "error_generic";
}

/** The `error` code the identity provider flow puts in the sign-in page address, as a message key. */
export function callbackErrorKey(code: string | null): ErrorKey | null {
  if (!code) return null;
  if (code === "signup_disabled") return "error_oidc_signup_closed";
  if (code === "account_not_linked") return "error_oidc_not_linked";
  return "error_generic";
}

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Language saved on the profile, null until chosen. */
  locale: "fr" | "en" | null;
  /** Complete Preferences, defaults included. */
  preferences: Preferences;
  /** False for a user who only signs in through the identity provider: there is no password to change. */
  hasPassword: boolean;
}

let onUnauthorized: (() => void) | null = null;

/** What a refused call (401) does: set by a signed-in page, never by the sign-in ones, where 401 is a wrong password. */
export function whenUnauthorized(handler: (() => void) | null) {
  onUnauthorized = handler;
}

/** The one way this interface calls the server, so that an ended session is noticed whatever the call. */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status === 401) onUnauthorized?.();
  // Read to the end even by a caller who only wants the status: a data answer is not cacheable, and the browser keeps
  // the request of such an answer open until its body has been read.
  void res.clone().arrayBuffer().catch(() => undefined);
  return res;
}

async function send(path: string, body: unknown) {
  const res = await apiFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.ok) return null;
  return errorKey(res.status, await res.json().catch(() => null));
}

/** Each call returns null on success, or the message key of the error. */
export const signIn = (email: string, password: string) => send("/api/auth/sign-in/email", { email, password });
export const signOut = () => send("/api/auth/sign-out", {});
export const createAdmin = (input: { name: string; email: string; password: string; token: string }) =>
  send("/api/setup", input);

export const saveLocale = (locale: "fr" | "en") => send("/api/me/locale", { locale });
/** Saves a partial change of the Preferences; the complete Preferences the server answers, null when it refuses. */
export async function savePreferences(patch: Partial<Preferences>): Promise<Preferences | null> {
  const res = await apiFetch("/api/me/preferences", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
  return res.ok ? (await res.json()).preferences : null;
}
export const changePassword = (currentPassword: string, newPassword: string, revokeOtherSessions: boolean) =>
  send("/api/auth/change-password", { currentPassword, newPassword, revokeOtherSessions });

export async function fetchMe(): Promise<{ user: CurrentUser; session: SessionStatus } | null> {
  const res = await apiFetch("/api/me");
  return res.ok ? res.json() : null;
}

/** Changes the session limits: the session as it then is, or the error code of the server. */
export async function saveSessionLimits(
  patch: { sessionIdle?: SessionIdle; sessionMax?: SessionMax },
  password?: string,
): Promise<{ session: SessionStatus } | { code: string }> {
  const out = await workspaceCall("/api/me/session-limits", "POST", { ...patch, password });
  return out.ok ? { session: out.body } : { code: out.code };
}

/** The open sessions of the User; else whether the list is not offered here or could not be read. */
export async function fetchOpenSessions(): Promise<{ sessions: OpenSession[] } | { failure: "absent" | "error" }> {
  try {
    const res = await apiFetch("/api/me/sessions");
    if (!res.ok) return { failure: listFailure(res.status) };
    return { sessions: (await res.json()).sessions };
  } catch {
    return { failure: "error" };
  }
}

/** Null on success, else the error code. "session_not_found": it was closed or over already. */
export async function closeSession(id: string): Promise<string | null> {
  const out = await workspaceCall(`/api/me/sessions/${encodeURIComponent(id)}`, "DELETE");
  return out.ok ? null : out.code;
}

/** Null on success, else the error code. */
export async function closeOtherSessions(): Promise<string | null> {
  const out = await workspaceCall("/api/me/sessions", "DELETE");
  return out.ok ? null : out.code;
}

export const signUp = (input: { name: string; email: string; password: string }) =>
  send("/api/auth/sign-up/email", input);

export interface AccessConfig {
  allowSignup: boolean;
  passwordLogin: boolean;
  /** The identity provider, when one is configured. */
  oidc: { name: string } | null;
  /** The installed version, "dev" for a build that is not a release. */
  version: string;
  /** Its release page, null when it has none. */
  releaseUrl: string | null;
}

export type InstalledVersion = Pick<AccessConfig, "version" | "releaseUrl">;

export interface Release {
  version: string;
  url: string;
}

/** The release newer than the installed one, for a signed-in user; null when there is none (or no answer). */
export async function fetchNewerRelease(): Promise<Release | null> {
  const res = await apiFetch("/api/me/newer-release");
  return res.ok ? (await res.json()).release : null;
}

/** Starts the identity provider flow: returns the address to go to, or the message key of the error. */
export async function startOidc(returnTo: { callbackURL: string; errorCallbackURL: string }): Promise<{ url: string } | { error: ErrorKey }> {
  const res = await apiFetch("/api/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: "oidc", ...returnTo }),
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body?.url) return { url: body.url };
  return { error: errorKey(res.status, body) };
}

export async function fetchConfig(): Promise<AccessConfig> {
  const res = await apiFetch("/api/config");
  if (!res.ok) throw new Error("config unavailable");
  return res.json();
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  color: string;
}

export interface WorkspaceList {
  workspaces: WorkspaceSummary[];
  lastWorkspaceId: string | null;
}

export async function fetchWorkspaces(): Promise<WorkspaceList | null> {
  const res = await apiFetch("/api/workspaces");
  return res.ok ? res.json() : null;
}

/** Remembers the workspace as the last one used; false when the server refused it. */
export const saveLastWorkspace = (id: string) =>
  apiFetch(`/api/workspaces/${encodeURIComponent(id)}/last-used`, { method: "POST" }).then((res) => res.ok);

export type WorkspaceResult = { workspace: WorkspaceSummary } | { code: string };

export async function workspaceCall(path: string, method: string, body?: unknown): Promise<{ ok: true; body: any } | { ok: false; code: string }> {
  let res: Response;
  try {
    res = await apiFetch(path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, code: "network" };
  }
  const json = await res.json().catch(() => null);
  return res.ok ? { ok: true, body: json } : { ok: false, code: json?.error ?? "" };
}

/** Each call returns the workspace, or the error code of the server. */
export async function createWorkspace(input: { name: string; color?: string }): Promise<WorkspaceResult> {
  const out = await workspaceCall("/api/workspaces", "POST", input);
  return out.ok ? { workspace: out.body } : { code: out.code };
}

export async function updateWorkspace(id: string, changes: { name?: string; color?: string }): Promise<WorkspaceResult> {
  const out = await workspaceCall(`/api/workspaces/${encodeURIComponent(id)}`, "PATCH", changes);
  return out.ok ? { workspace: out.body } : { code: out.code };
}

/** Null on success, else the error code. */
export async function deleteWorkspace(id: string, name: string): Promise<string | null> {
  const out = await workspaceCall(`/api/workspaces/${encodeURIComponent(id)}`, "DELETE", { name });
  return out.ok ? null : out.code;
}

/** The financial accounts of a workspace, null when the request fails. */
export async function fetchAccounts(workspaceId: string): Promise<AccountWithBalances[] | null> {
  const list = await fetchAccountList(workspaceId);
  return list ? list.accounts : null;
}

export interface AccountList {
  accounts: AccountWithBalances[];
  /** Totals per currency, by currency code, computed by the server. */
  totals: CurrencyTotal[];
  /** Currency of the account created last in the workspace, null without account. */
  lastCurrency: string | null;
}

/** The accounts with what the creation form needs, null when the request fails. */
export async function fetchAccountList(workspaceId: string, today = localToday(), until?: string, from?: string): Promise<AccountList | null> {
  try {
    const res = await apiFetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/accounts?today=${today}${until ? `&until=${until}` : ""}${until && from ? `&from=${from}` : ""}`);
    if (!res.ok) return null;
    const body = await res.json();
    return { accounts: body.accounts, totals: body.totals ?? [], lastCurrency: body.lastCurrency ?? null };
  } catch {
    return null;
  }
}

export interface AccountBody {
  name: string;
  color: string;
  currency: string;
  /** Integer in minor units. */
  openingBalance: number;
}

const accountsPath = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/accounts`;

/** Each call returns the account, or the error code of the server. */
export async function createAccount(workspaceId: string, input: AccountBody): Promise<{ account: Account } | { code: string }> {
  const out = await workspaceCall(accountsPath(workspaceId), "POST", input);
  return out.ok ? { account: out.body } : { code: out.code };
}

export async function updateAccount(workspaceId: string, id: string, changes: Partial<AccountBody>): Promise<{ account: Account } | { code: string }> {
  const out = await workspaceCall(`${accountsPath(workspaceId)}/${encodeURIComponent(id)}`, "PATCH", changes);
  return out.ok ? { account: out.body } : { code: out.code };
}

/** Null on success, else the error code. */
export async function deleteAccount(workspaceId: string, id: string, name: string, today = localToday()): Promise<string | null> {
  const out = await workspaceCall(`${accountsPath(workspaceId)}/${encodeURIComponent(id)}`, "DELETE", { name, today });
  return out.ok ? null : out.code;
}

/** One section of the home page: a page of the operation list, null when the request fails. */
export async function fetchOperations(workspaceId: string, query: string): Promise<Section | null> {
  try {
    const res = await apiFetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/operations?${query}`);
    if (!res.ok) return null;
    const body = await res.json();
    return { rows: body.operations, total: body.total };
  } catch {
    return null;
  }
}

/** Clears or un-clears an operation: the operation as saved, or null when the request fails. */
export async function setCleared(workspaceId: string, operationId: string, cleared: boolean): Promise<HomeOperation | null> {
  const out = await workspaceCall(`/api/workspaces/${encodeURIComponent(workspaceId)}/operations/${encodeURIComponent(operationId)}`, "PATCH", { cleared });
  return out.ok ? out.body : null;
}
