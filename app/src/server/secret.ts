/** Signing secret of the sessions: required, except in development and test where a fixed one is used. */
export function resolveSecret(env: Record<string, string | undefined>): string {
  const devOnly = env.NODE_ENV === "development" || env.NODE_ENV === "test";
  const secret = env.BETTER_AUTH_SECRET || (devOnly ? "development-only-secret-change-me-0123456789" : "");
  if (secret.length < 32) throw new Error("BETTER_AUTH_SECRET must be set to a random string of at least 32 characters");
  return secret;
}
