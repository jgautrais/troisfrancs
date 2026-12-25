import { count, eq } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { genericOAuth } from "better-auth/plugins";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { Database } from "./db";
import * as schema from "./db/schema";
import { user as userTable } from "./db/schema";
import { createDefaultWorkspace } from "./workspaces";
import { DEFAULT_ACCESS, isSignupAllowed, type AccessSettings } from "./access";
import { OIDC_PROVIDER_ID, type OidcSettings } from "./oidc";
import { PASSWORD_MAX, PASSWORD_MIN } from "./password";
import {
  createRateLimitStore,
  currentPasswordRateLimitKey,
  signInAddressRateLimitKey,
  type RateLimitStore,
} from "./rate-limit-store";
import { limitsFor, sessionEnd } from "./current-session";
import { SESSION_MAX_MS, type SessionLimits } from "../shared/session-limits";

export interface AuthOptions {
  database: Database;
  /** Public address of the app, used for cookies and the origin check. */
  baseUrl: string;
  secret: string;
  /** Seconds a client is blocked after too many sign-in attempts. */
  loginBlockSeconds?: number;
  access?: AccessSettings;
  /** Counters of the sign-in limit; the app keeps a handle to clear them after a successful sign-in. */
  rateLimitStore?: RateLimitStore;
  /** Identity provider; without it no OIDC route exists. */
  oidc?: OidcSettings | null;
  /** Session limits imposed on every User, over their Preferences. */
  sessionLimits?: SessionLimits;
}

/** The answer of the limit per client address, so that no limit can be told from another. */
const tooManyAttempts = (retryAfter: number) =>
  new APIError("TOO_MANY_REQUESTS", { message: "Too many requests. Please try again later." }, { "x-retry-after": String(retryAfter) });

export function createAuth({ database, baseUrl, secret, loginBlockSeconds = 600, access = DEFAULT_ACCESS, oidc = null, rateLimitStore = createRateLimitStore(database, loginBlockSeconds), sessionLimits }: AuthOptions) {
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
    // Nothing calls it, and it would be one more way to try the current password. The library marks it as for
    // the server only, but serves it all the same.
    disabledPaths: ["/verify-password"],
    // Limits the library does not have. Run by the library itself, after its limit per client address:
    // a request refused there never reaches them.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-in/email" && typeof ctx.body?.email === "string") {
          const attempt = await rateLimitStore.consumeSignInAddress(ctx.body.email);
          if (!attempt.allowed) throw tooManyAttempts(attempt.retryAfter!);
        }
        if (ctx.path === "/change-password") {
          const { currentPassword, newPassword } = ctx.body ?? {};
          // Only what the library goes on to compare with the current password is an attempt.
          if (typeof currentPassword !== "string" || typeof newPassword !== "string") return;
          if (newPassword.length < PASSWORD_MIN || newPassword.length > PASSWORD_MAX) return;
          const current = await getSessionFromCtx(ctx);
          if (!current) return;
          const attempt = await rateLimitStore.consumeCurrentPassword(current.user.id);
          if (!attempt.allowed) throw tooManyAttempts(attempt.retryAfter);
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (isAPIError(ctx.context.returned)) return;
        if (ctx.path === "/sign-in/email") await rateLimitStore.reset(signInAddressRateLimitKey(ctx.body.email));
        if (ctx.path === "/change-password") {
          const { user } = ctx.context.returned as { user: { id: string } };
          await rateLimitStore.reset(currentPasswordRateLimitKey(user.id));
        }
      }),
    },
    databaseHooks: {
      // The tokens of the identity provider are never read back. The library encrypts the access and refresh
      // ones (see `account` below) but not the ID token, so that one is not kept.
      account: {
        create: { before: async () => ({ data: { idToken: null } }) },
        update: {
          before: async (changes) => ({
            data: {
              ...changes,
              idToken: null,
              // A provider sign-in that brings no refresh token must not leave a former one as it was.
              ...(changes.providerId ? { refreshToken: changes.refreshToken ?? null } : {}),
            },
          }),
        },
      },
      session: {
        create: {
          // Every new session (sign-in, sign-up, password change) ends according to the limits of its User.
          before: async (created) => {
            const [row] = await database.db.select({ preferences: userTable.preferences }).from(userTable).where(eq(userTable.id, created.userId));
            const createdAt = created.createdAt ?? new Date();
            return { data: { ...created, createdAt, lastActivityAt: createdAt, expiresAt: sessionEnd(limitsFor(row?.preferences, sessionLimits), createdAt, createdAt) } };
          },
        },
      },
      user: {
        create: {
          // The first account comes from the setup page (or the seed), which call createAccount outside
          // any library request. An account created by a request (sign-up form, identity provider)
          // while none exists would close setup for good: refuse it.
          before: async (_created, context) => {
            if (!context) return;
            const [row] = await database.db.select({ n: count() }).from(userTable);
            if (row.n === 0) return false;
          },
          // Every path that creates a user (setup, seed, sign-up form, identity provider) ends here.
          // Best effort: a failure here must not undo the account being created (the password is linked right
          // after this hook). Going to `/` creates the Default workspace of a user who has none.
          after: async (created) => {
            try {
              await createDefaultWorkspace(database.db, created.id, (created as { locale?: string | null }).locale);
            } catch (error) {
              console.error(`Default workspace not created for user ${created.id}; it is created on first visit`, error);
            }
          },
        },
      },
    },
    emailAndPassword: {
      // Second guard behind the one in app.ts: the library itself refuses password sign-in.
      enabled: access.passwordLogin,
      // Closed unless ALLOW_SIGNUP; the app also refuses the route itself (see app.ts).
      disableSignUp: !isSignupAllowed(access),
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
    },
    // A provider that declares the e-mail verified is attached to the account with that address
    // (unverified: no attachment). Accounts here never have a verified e-mail, so when sign-up is open
    // (anyone could register an address before its owner and wait for them) the library refuses to
    // attach a provider to a local account; with sign-up closed only the administrator creates accounts.
    account: { encryptOAuthTokens: true, accountLinking: { enabled: true, requireLocalEmailVerified: isSignupAllowed(access) } },
    plugins: oidc
      ? [
          genericOAuth({
            config: [
              {
                providerId: OIDC_PROVIDER_ID,
                discoveryUrl: oidc.discoveryUrl,
                clientId: oidc.clientId,
                clientSecret: oidc.clientSecret,
                scopes: ["openid", "profile", "email"],
                pkce: true,
                // Fail closed: no ID token verification, no provider.
                requireIdTokenVerification: true,
                // New accounts follow the same rule as the sign-up form.
                disableSignUp: !isSignupAllowed(access),
              },
            ],
          }),
        ]
      : [],
    // The library never extends a session: `current-session.ts` applies the two limits. `expiresIn` is the
    // longest of them, so that the cookie never expires before the session does in the database.
    session: {
      expiresIn: SESSION_MAX_MS["30d"] / 1000,
      disableSessionRefresh: true,
      additionalFields: { lastActivityAt: { type: "date", required: false, input: false, returned: false } },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: { "/sign-in/email": { window: 60, max: 5 } },
      customStorage: rateLimitStore,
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
