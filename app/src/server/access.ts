/** Who may create an account and how people sign in (environment settings). */
export interface AccessSettings {
  /** `ALLOW_SIGNUP`: anyone may create an account. Default: false. */
  allowSignup: boolean;
  /** `PASSWORD_LOGIN`: e-mail and password sign-in is accepted. Default: true. */
  passwordLogin: boolean;
}

export const DEFAULT_ACCESS: AccessSettings = { allowSignup: false, passwordLogin: true };

/** A boolean environment setting: "true" or "false", anything else is the default. */
export const flag = (value: string | undefined, fallback: boolean) => {
  const v = value?.trim().toLowerCase();
  return v === "true" ? true : v === "false" ? false : fallback;
};

export function parseAccessSettings(env: Record<string, string | undefined>): AccessSettings {
  return {
    allowSignup: flag(env.ALLOW_SIGNUP, DEFAULT_ACCESS.allowSignup),
    passwordLogin: flag(env.PASSWORD_LOGIN, DEFAULT_ACCESS.passwordLogin),
  };
}

/**
 * The one server-side decision on creating an account, whatever the way in
 * (sign-up form, API, or an external identity provider creating accounts on first sign-in).
 */
export function isSignupAllowed(access: AccessSettings): boolean {
  return access.allowSignup;
}

/** Messages to log at startup when the settings leave nobody able to sign in. */
export function accessWarnings(access: AccessSettings, { otherSignIn }: { otherSignIn: boolean }): string[] {
  if (access.passwordLogin || otherSignIn) return [];
  return ["PASSWORD_LOGIN is false and no other sign-in method is configured: nobody will be able to sign in."];
}
