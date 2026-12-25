import { count, eq } from "drizzle-orm";
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { DEFAULT_ACCESS, isSignupAllowed, type AccessSettings } from "./access";
import { createAccount, createAuth } from "./auth";
import { createRateLimitStore, signInRateLimitKey } from "./rate-limit-store";
import type { OidcSettings } from "./oidc";
import { installedReleaseUrl, isReleaseVersion, newerRelease, type LatestRelease } from "./latest-release";
import { createClientIpResolver, DEFAULT_TRUSTED_PROXIES } from "./client-ip";
import type { Database } from "./db";
import { user } from "./db/schema";
import { createSessions } from "./current-session";
import { securityHeaders } from "./security-headers";
import { safeNext } from "../shared/safe-next";
import { isSessionIdle, isSessionMax, type SessionLimits } from "../shared/session-limits";
import { mergePreferences, parsePatch, userPreferences } from "./preferences";
import { isAuthPath, normalizePath, originGuard } from "./origin-guard";
import { isValidPassword } from "./password";
import { tokensMatch } from "./setup-token";
import type { ExportSettings } from "./workspaces/export-routes";
import { workspaceRoutes } from "./workspaces/routes";
import { resolveHomeWorkspace } from "./workspaces/service";

export interface AppOptions {
  version: string;
  /** Directory holding the built front end (Vite output). */
  webRoot: string;
  database: Database;
  /** Public address of the app (cookies, origin check, setup instructions). */
  baseUrl: string;
  /** Secret signing the session cookies. */
  secret: string;
  /** Token the setup page asks for, valid only while no account exists. */
  setupToken: string;
  /** Proxies (addresses or CIDR ranges) whose `X-Forwarded-For` is believed. */
  trustedProxies?: string[];
  /** Seconds a client is blocked after too many sign-in attempts. */
  loginBlockSeconds?: number;
  /** Access settings (ALLOW_SIGNUP, PASSWORD_LOGIN); default: sign-up closed, password sign-in on. */
  access?: Partial<AccessSettings>;
  /** Identity provider (OIDC_*); null or absent: no OIDC. */
  oidc?: OidcSettings | null;
  /** Today as "YYYY-MM-DD", to place the horizon of the recurrences; default: today in UTC. Injected in the tests. */
  today?: () => string;
  /** Asks which release is the latest (`UPDATE_CHECK`); absent: nothing is asked. */
  latestRelease?: LatestRelease;
  /** Session limits imposed on every User: they win over the Preferences and cannot be changed. */
  sessionLimits?: SessionLimits;
  /** Limits of the data exports; injected in the tests. */
  exports?: ExportSettings;
}

type Peer = { requestIP?: (req: Request) => { address: string } | null };

/** Former pages, now sections of Settings. */
const MOVED_PAGES: Record<string, string> = {
  "/profile": "/settings/security",
  "/workspaces": "/settings/workspaces",
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** At least one limit, each in its list, and possibly the password; null for anything else. */
function parseSessionLimitsBody(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { sessionIdle, sessionMax, password, ...unknown } = body as Record<string, unknown>;
  if (Object.keys(unknown).length > 0 || (sessionIdle === undefined && sessionMax === undefined)) return null;
  if (sessionIdle !== undefined && !isSessionIdle(sessionIdle)) return null;
  if (sessionMax !== undefined && !isSessionMax(sessionMax)) return null;
  if (password !== undefined && typeof password !== "string") return null;
  return { sessionIdle, sessionMax, password };
}

export function createApp(options: AppOptions) {
  const { version, webRoot, database, setupToken } = options;
  const access: AccessSettings = { ...DEFAULT_ACCESS, ...options.access };
  const app = new Hono<{ Bindings: Peer }>();
  // First: every answer passes through it, whichever route or error makes it.
  app.use("*", securityHeaders());
  const rateLimitStore = createRateLimitStore(database, options.loginBlockSeconds ?? 600);
  const auth = createAuth({
    database,
    rateLimitStore,
    baseUrl: options.baseUrl,
    secret: options.secret,
    loginBlockSeconds: options.loginBlockSeconds,
    access,
    oidc: options.oidc,
    sessionLimits: options.sessionLimits,
  });
  const sessions = createSessions({ database, auth, rateLimitStore, passwordLogin: access.passwordLogin, imposed: options.sessionLimits });
  const resolveClientIp = createClientIpResolver(options.trustedProxies ?? DEFAULT_TRUSTED_PROXIES);
  let setupClaimed = false;

  /** The latest known release; nothing is asked for an installed version that is not a release. */
  const latestRelease = () => (isReleaseVersion(version) ? (options.latestRelease?.latest() ?? null) : null);

  const hasAccount = async () => {
    const [row] = await database.db.select({ n: count() }).from(user);
    return row.n > 0;
  };

  // Every write route under /api, now and later; /api/auth/* is covered by Better Auth itself.
  const guard = originGuard(options.baseUrl);
  app.use("/api/*", (c, next) => (isAuthPath(c.req.path) ? next() : guard(c, next)));

  app.get("/api/health", async (c) => {
    try {
      await database.ping();
    } catch {
      return c.json({ status: "error", version }, 503);
    }
    return c.json({ status: "ok", version });
  });

  app.get("/api/setup/status", async (c) => c.json({ setupRequired: !(await hasAccount()) }));

  app.post("/api/setup", async (c) => {
    if (await hasAccount()) return c.json({ error: "setup_closed" }, 409);
    const body = await c.req.json().catch(() => null);
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    if (!body || !tokensMatch(setupToken, str(body.token))) return c.json({ error: "invalid_token" }, 403);
    const name = str(body.name).trim();
    const email = str(body.email).trim();
    const password = str(body.password);
    if (!name || name.length > 100) return c.json({ error: "invalid_name" }, 400);
    if (!EMAIL.test(email) || email.length > 254) return c.json({ error: "invalid_email" }, 400);
    if (!isValidPassword(password)) return c.json({ error: "invalid_password" }, 400);

    // Only one request may create the administrator.
    if (setupClaimed) return c.json({ error: "setup_closed" }, 409);
    setupClaimed = true;
    try {
      await createAccount(auth, { name, email, password, role: "admin" });
    } catch (e) {
      setupClaimed = false;
      throw e;
    }
    return c.json({ ok: true });
  });

  /** Replaces whatever the client sent as X-Forwarded-For with the address the app trusts. */
  const withClientIp = (req: Request, env: Peer | undefined) => {
    const headers = new Headers(req.headers);
    const ip = resolveClientIp(env?.requestIP?.(req)?.address, req.headers.get("x-forwarded-for"));
    if (ip) headers.set("x-forwarded-for", ip);
    else headers.delete("x-forwarded-for");
    return new Request(req, { headers });
  };

  // What the front end needs to know to show or hide the sign-up link and the password form, and the footer.
  // Public: it never says whether a newer release exists (see /api/me/newer-release).
  app.get("/api/config", (c) =>
    c.json({
      allowSignup: access.allowSignup,
      passwordLogin: access.passwordLogin,
      oidc: options.oidc ? { name: options.oidc.name } : null,
      version,
      releaseUrl: installedReleaseUrl(version, latestRelease()),
    }),
  );

  app.on(["GET", "POST"], "/api/auth/*", async (c, next) => {
    // Refused here, not only hidden in the UI.
    const path = normalizePath(c.req.path);
    if (path === "/api/auth/sign-up/email" && !isSignupAllowed(access)) return c.json({ error: "signup_closed" }, 403);
    if (path === "/api/auth/sign-in/email" && !access.passwordLogin) return c.json({ error: "password_login_disabled" }, 403);
    // The first account is made by the setup page, never by sign-up.
    if (path === "/api/auth/sign-up/email" && !(await hasAccount())) return c.json({ error: "setup_required" }, 403);
    return next();
  });
  app.on(["GET", "POST"], "/api/auth/*", async (c) => {
    const req = withClientIp(c.req.raw, c.env);
    // A session that is over is deleted first, so the library does not see it any more.
    await sessions.current(req.headers);
    const res = await auth.handler(req);
    // Only failed password sign-ins count against the limit: a successful one clears the counter.
    const ip = req.headers.get("x-forwarded-for");
    if (res.ok && ip && c.req.method === "POST" && normalizePath(c.req.path) === "/api/auth/sign-in/email") {
      await rateLimitStore.reset(signInRateLimitKey(ip));
    }
    return res;
  });

  app.get("/api/me", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    if (!current) return c.json({ error: "unauthorized" }, 401);
    const { id, name, email } = current.user;
    const { role, locale } = current.user as { role?: string; locale?: string | null };
    return c.json({
      user: { id, name, email, role: role ?? "user", locale: locale ?? null, preferences: await userPreferences(database, id), hasPassword: await sessions.hasPassword(id) },
      session: await sessions.status(current),
    });
  });

  app.get("/api/me/session", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    if (!current) return c.json({ error: "unauthorized" }, 401);
    return c.json(await sessions.status(current));
  });

  // The page signals a gesture of the User: the only thing that postpones the idle limit.
  app.post("/api/me/activity", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    const status = current && (await sessions.recordActivity(current));
    if (!status) return c.json({ error: "unauthorized" }, 401);
    return c.json(status);
  });

  // The only route that changes the session limits. A refused password is never a 401, which means "signed out".
  app.post("/api/me/session-limits", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    if (!current) return c.json({ error: "unauthorized" }, 401);
    const body = parseSessionLimitsBody(await c.req.json().catch(() => null));
    if (!body) return c.json({ error: "invalid_session_limits" }, 400);
    if (options.sessionLimits) return c.json({ error: "session_limits_fixed" }, 403);
    const { password, ...patch } = body;
    const out = await sessions.changeLimits(current, patch, password);
    if (out.ok) return c.json(out.session);
    if (out.status === 429) c.header("x-retry-after", String(out.retryAfter));
    return c.json({ error: out.error }, out.status);
  });

  // The open sessions, by id: the routes of the auth library answer with their tokens.
  app.get("/api/me/sessions", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    if (!current) return c.json({ error: "unauthorized" }, 401);
    return c.json({ sessions: await sessions.list(current) });
  });

  app.delete("/api/me/sessions/:id", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    if (!current) return c.json({ error: "unauthorized" }, 401);
    const id = c.req.param("id");
    // Signing out is what ends this one.
    if (id === current.id) return c.json({ error: "current_session" }, 409);
    const outcome = await sessions.close(current, id);
    if (outcome === "unauthorized") return c.json({ error: "unauthorized" }, 401);
    if (outcome === "not_found") return c.json({ error: "session_not_found" }, 404);
    return c.json({ ok: true });
  });

  app.delete("/api/me/sessions", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    if (!current) return c.json({ error: "unauthorized" }, 401);
    if (!(await sessions.closeOthers(current))) return c.json({ error: "unauthorized" }, 401);
    return c.json({ ok: true });
  });

  app.get("/api/me/newer-release", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    if (!current) return c.json({ error: "unauthorized" }, 401);
    return c.json({ release: newerRelease(version, latestRelease()) });
  });

  app.patch("/api/me/preferences", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    if (!current) return c.json({ error: "unauthorized" }, 401);
    const patch = parsePatch(await c.req.json().catch(() => null));
    if (!patch) return c.json({ error: "invalid_preferences" }, 400);
    return c.json({ preferences: await mergePreferences(database, current.user.id, patch) });
  });

  app.post("/api/me/locale", async (c) => {
    const current = await sessions.current(c.req.raw.headers);
    if (!current) return c.json({ error: "unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    if (!body || !["fr", "en"].includes(body.locale)) return c.json({ error: "invalid_locale" }, 400);
    await database.db.update(user).set({ locale: body.locale }).where(eq(user.id, current.user.id));
    return c.json({ ok: true });
  });
  app.route("/api/workspaces", workspaceRoutes({ database, sessions, version, today: options.today, exports: options.exports }));
  app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

  // Page guard: a page is any path without a file extension.
  app.use("*", async (c, next) => {
    const path = c.req.path;
    if (!["GET", "HEAD"].includes(c.req.method) || path.split("/").pop()!.includes(".")) return next();
    if (!(await hasAccount())) return path === "/setup" ? next() : c.redirect("/setup");
    if (path === "/setup") return c.redirect("/login");
    const current = await sessions.current(c.req.raw.headers);
    const signedIn = !!current;
    // Where a signed-in user lands: the last used workspace.
    const home = async () => c.redirect(`/w/${await resolveHomeWorkspace(database, current!.user.id)}`);
    if (normalizePath(path) === "") return signedIn ? home() : c.redirect("/login");
    if (path === "/login") {
      if (!signedIn) return next();
      const back = safeNext(c.req.query("next"));
      return back ? c.redirect(back) : home();
    }
    if (path === "/signup") return signedIn ? home() : isSignupAllowed(access) ? next() : c.redirect("/login");
    if (!signedIn) {
      // Sign-in comes back to the page asked for.
      const { pathname, search } = new URL(c.req.url);
      const back = safeNext(pathname + search);
      return c.redirect(back ? `/login?next=${encodeURIComponent(back)}` : "/login");
    }
    const moved = MOVED_PAGES[normalizePath(path)];
    return moved ? c.redirect(moved) : next();
  });

  app.use("*", serveStatic({ root: webRoot }));
  // SPA fallback: any other route gets the front-end shell.
  app.get("*", serveStatic({ root: webRoot, path: "index.html" }));

  return app;
}
