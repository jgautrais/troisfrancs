/** The optional OpenID Connect provider (environment settings). Everything is off without them. */
export interface OidcSettings {
  /** `OIDC_DISCOVERY_URL`: the provider's `.well-known/openid-configuration` address. */
  discoveryUrl: string;
  /** `OIDC_CLIENT_ID` */
  clientId: string;
  /** `OIDC_CLIENT_SECRET` */
  clientSecret: string;
  /** `OIDC_NAME`: shown on the sign-in button. Default: "OpenID". */
  name: string;
}

/** Id of the provider in the account table and in the callback address. */
export const OIDC_PROVIDER_ID = "oidc";

type Env = Record<string, string | undefined>;
const KEYS = ["OIDC_DISCOVERY_URL", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"] as const;
const val = (env: Env, key: string) => env[key]?.trim() ?? "";

/** The settings, or null unless the discovery URL, client id and client secret are all set. */
export function parseOidcSettings(env: Env): OidcSettings | null {
  if (KEYS.some((k) => !val(env, k))) return null;
  return {
    discoveryUrl: val(env, "OIDC_DISCOVERY_URL"),
    clientId: val(env, "OIDC_CLIENT_ID"),
    clientSecret: val(env, "OIDC_CLIENT_SECRET"),
    name: val(env, "OIDC_NAME") || "OpenID",
  };
}

/** Messages to log at startup when OIDC is only partly configured (so it stays off). */
export function oidcWarnings(env: Env): string[] {
  const missing = KEYS.filter((k) => !val(env, k));
  if (missing.length === 0 || missing.length === KEYS.length) return [];
  return [`OIDC is off because ${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} not set.`];
}
