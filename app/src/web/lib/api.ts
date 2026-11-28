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
  PASSWORD_TOO_SHORT: "error_invalid_password",
  PASSWORD_TOO_LONG: "error_invalid_password",
};

/** Maps a failed response (status and JSON body) to a message key. */
export function errorKey(status: number, body: { error?: string; code?: string } | null): ErrorKey {
  if (status === 429) return "error_too_many_attempts";
  return byCode[body?.error ?? body?.code ?? ""] ?? "error_generic";
}

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Language saved on the profile, null until chosen. */
  locale: "fr" | "en" | null;
}

async function send(path: string, body: unknown) {
  const res = await fetch(path, {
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
export const changePassword = (currentPassword: string, newPassword: string, revokeOtherSessions: boolean) =>
  send("/api/auth/change-password", { currentPassword, newPassword, revokeOtherSessions });

export async function fetchMe(): Promise<CurrentUser | null> {
  const res = await fetch("/api/me");
  return res.ok ? (await res.json()).user : null;
}

export const signUp = (input: { name: string; email: string; password: string }) =>
  send("/api/auth/sign-up/email", input);

export interface AccessConfig {
  allowSignup: boolean;
  passwordLogin: boolean;
}

export async function fetchConfig(): Promise<AccessConfig> {
  const res = await fetch("/api/config");
  if (!res.ok) throw new Error("config unavailable");
  return res.json();
}
