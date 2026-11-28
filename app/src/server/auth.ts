import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { Database } from "./db";
import * as schema from "./db/schema";
import { DEFAULT_ACCESS, isSignupAllowed, type AccessSettings } from "./access";
import { PASSWORD_MAX, PASSWORD_MIN } from "./password";
import { createRateLimitStore } from "./rate-limit-store";

export const SESSION_DAYS = 30;

export interface AuthOptions {
  database: Database;
  /** Public address of the app, used for cookies and the origin check. */
  baseUrl: string;
  secret: string;
  /** Seconds a client is blocked after too many sign-in attempts. */
  loginBlockSeconds?: number;
  access?: AccessSettings;
}

export function createAuth({ database, baseUrl, secret, loginBlockSeconds = 600, access = DEFAULT_ACCESS }: AuthOptions) {
  return betterAuth({
    baseURL: baseUrl,
    secret,
    database: drizzleAdapter(database.db, { provider: "pg", schema }),
    user: {
      additionalFields: {
        role: { type: "string", required: false, defaultValue: "user", input: false },
        locale: { type: "string", required: false, input: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      // Closed unless ALLOW_SIGNUP; the app also refuses the route itself (see app.ts).
      disableSignUp: !isSignupAllowed(access),
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
    },
    // 30 days, pushed back whenever the session is used (at most once a day).
    session: { expiresIn: SESSION_DAYS * 86_400, updateAge: 86_400 },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: { "/sign-in/email": { window: 60, max: 5 } },
      customStorage: createRateLimitStore(database, loginBlockSeconds),
    },
    // The app puts the resolved client address here, replacing whatever the client sent.
    advanced: { ipAddress: { ipAddressHeaders: ["x-forwarded-for"] } },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Creates an account directly (setup page, seed): it does not depend on ALLOW_SIGNUP. */
export async function createAccount(
  auth: Auth,
  input: { name: string; email: string; password: string; role: "admin" | "user" },
) {
  const ctx = await auth.$context;
  const created = await ctx.internalAdapter.createUser({
    name: input.name,
    email: input.email.trim().toLowerCase(),
    emailVerified: false,
    role: input.role,
  }, { method: "email-password" });
  await ctx.internalAdapter.linkAccount({
    userId: created.id,
    providerId: "credential",
    accountId: created.id,
    password: await ctx.password.hash(input.password),
  });
  return created;
}
