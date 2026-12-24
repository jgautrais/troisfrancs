import { and, desc, eq, gt, isNotNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import {
  lengthensSession,
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
  type SessionIdle,
  type SessionLimits,
  type SessionMax,
} from "../shared/session-limits";
import type { OpenSession } from "../shared/open-sessions";
import type { Auth } from "./auth";
import { describeClient } from "./client-software";
import type { Database } from "./db";
import { account, session, user } from "./db/schema";
import { readPreferences } from "./preferences";
import { sessionLimitsRateLimitKey, type RateLimitStore } from "./rate-limit-store";

/** Activity is written at most once in this delay. */
const ACTIVITY_EVERY_MS = 60_000;
/** Without a password, lengthening a limit needs a sign-in more recent than this. */
const RECENT_SIGN_IN_MS = 10 * 60_000;
/** Password attempts allowed per User, the same as the sign-in ones. */
const PASSWORD_ATTEMPTS = { window: 60, max: 5 };

/** The limits of a User: the imposed ones when there are some, else their Preferences. */
export function limitsFor(stored: unknown, imposed?: SessionLimits): SessionLimits {
  if (imposed) return imposed;
  const { sessionIdle, sessionMax } = readPreferences(stored);
  return { idle: sessionIdle, max: sessionMax };
}

/** When a session ends: the maximum counts from sign-in, the idle delay from the last activity. */
export function sessionEnd(limits: SessionLimits, createdAt: Date, lastActivityAt: Date): Date {
  return new Date(Math.min(createdAt.getTime() + SESSION_MAX_MS[limits.max], lastActivityAt.getTime() + SESSION_IDLE_MS[limits.idle]));
}

/** The same end, computed by the database for each row of `session`. */
function sessionEndSql(limits: SessionLimits): SQL {
  const byMax = sql`${session.createdAt} + make_interval(secs => ${SESSION_MAX_MS[limits.max] / 1000})`;
  if (limits.idle === "never") return byMax;
  return sql`least(${byMax}, ${session.lastActivityAt} + make_interval(secs => ${SESSION_IDLE_MS[limits.idle] / 1000}))`;
}

/** Rows still alive under these limits. `expires_at` is checked too: a session once over stays over. */
function live(limits: SessionLimits, now: Date): SQL[] {
  const conditions = [gt(session.expiresAt, now), gt(session.createdAt, new Date(now.getTime() - SESSION_MAX_MS[limits.max]))];
  if (limits.idle !== "never") conditions.push(gt(session.lastActivityAt, new Date(now.getTime() - SESSION_IDLE_MS[limits.idle])));
  return conditions;
}

const isLive = (limits: SessionLimits, row: { createdAt: Date; lastActivityAt: Date; expiresAt: Date }, now: Date) =>
  now < row.expiresAt && now < sessionEnd(limits, row.createdAt, row.lastActivityAt);

export type CurrentSession = NonNullable<Awaited<ReturnType<ReturnType<typeof createSessions>["current"]>>>;

export type LimitsRefusal =
  | { error: "password_required" | "wrong_password" | "recent_sign_in_required"; status: 403 }
  | { error: "too_many_attempts"; status: 429; retryAfter: number }
  | { error: "unauthorized"; status: 401 };

export interface SessionsOptions {
  database: Database;
  auth: Auth;
  rateLimitStore: RateLimitStore;
  passwordLogin: boolean;
  /** Limits imposed on every User, over their Preferences. */
  imposed?: SessionLimits;
}

/** The only way the app knows who is signed in: it applies both limits and never records any activity. */
export function createSessions({ database, auth, rateLimitStore, passwordLogin, imposed }: SessionsOptions) {
  /** The row of a session and the limits that apply to it, read in one statement. */
  const read = async (id: string) => {
    const [row] = await database.db
      .select({
        id: session.id,
        createdAt: session.createdAt,
        lastActivityAt: session.lastActivityAt,
        expiresAt: session.expiresAt,
        preferences: user.preferences,
      })
      .from(session)
      .innerJoin(user, eq(user.id, session.userId))
      .where(eq(session.id, id));
    return row && { ...row, limits: limitsFor(row.preferences, imposed) };
  };

  /** Whether the user can sign in with a password: the row a password change needs (a provider sign-in has none). */
  const passwordHash = async (userId: string) => {
    const [row] = await database.db
      .select({ password: account.password })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, "credential"), isNotNull(account.password)))
      .limit(1);
    return row?.password ?? null;
  };

  const hasPassword = async (userId: string) => (await passwordHash(userId)) !== null;

  /** The signed-in session of a request, or null. A session that is over is deleted. */
  async function current(headers: Headers) {
    const found = await auth.api.getSession({ headers });
    if (!found) return null;
    const row = await read(found.session.id);
    if (!row) return null;
    if (!isLive(row.limits, row, new Date())) {
      await database.db.delete(session).where(eq(session.id, row.id));
      return null;
    }
    return { user: found.user, id: row.id, createdAt: row.createdAt, lastActivityAt: row.lastActivityAt, limits: row.limits };
  }

  /** What the front end knows of its session: delays left rather than dates, the browser clock may be wrong. */
  async function status(of: { user: { id: string }; createdAt: Date; lastActivityAt: Date; limits: SessionLimits }) {
    const now = Date.now();
    const { idle, max } = of.limits;
    const left = (end: number) => Math.max(0, end - now);
    return {
      idle,
      max,
      fixed: imposed !== undefined,
      confirm: passwordLogin && (await hasPassword(of.user.id)) ? ("password" as const) : ("recent" as const),
      idleLeftMs: idle === "never" ? null : left(of.lastActivityAt.getTime() + SESSION_IDLE_MS[idle]),
      maxLeftMs: left(of.createdAt.getTime() + SESSION_MAX_MS[max]),
    };
  }

  /**
   * Records an activity, at most once a minute, and returns the session as it then is, or null when it is over.
   * The update itself requires a live session: it cannot bring one back.
   */
  async function recordActivity(of: CurrentSession) {
    await database.db.transaction(async (tx) => {
      // Shared lock on the user: the limits cannot change between their reading and the write.
      const [owner] = await tx.select({ preferences: user.preferences }).from(user).where(eq(user.id, of.user.id)).for("share");
      if (!owner) return;
      const limits = limitsFor(owner.preferences, imposed);
      const now = new Date();
      const idleEnd =
        limits.idle === "never"
          ? sql``
          : sql`, ${new Date(now.getTime() + SESSION_IDLE_MS[limits.idle]).toISOString()}::timestamp`;
      await tx
        .update(session)
        .set({
          lastActivityAt: now,
          expiresAt: sql`least(${session.createdAt} + make_interval(secs => ${SESSION_MAX_MS[limits.max] / 1000})${idleEnd})`,
        })
        .where(and(eq(session.id, of.id), lte(session.lastActivityAt, new Date(now.getTime() - ACTIVITY_EVERY_MS)), ...live(limits, now)));
    });
    const row = await read(of.id);
    if (!row || !isLive(row.limits, row, new Date())) return null;
    return status({ user: of.user, ...row });
  }

  /** Checks the password of a user, counting the attempts; a success forgets them. */
  async function checkPassword(userId: string, password: string): Promise<LimitsRefusal | null> {
    const key = sessionLimitsRateLimitKey(userId);
    const attempt = await rateLimitStore.consume(key, PASSWORD_ATTEMPTS);
    if (!attempt.allowed) return { error: "too_many_attempts", status: 429, retryAfter: attempt.retryAfter ?? PASSWORD_ATTEMPTS.window };
    const ctx = await auth.$context;
    const hash = await passwordHash(userId);
    const right = hash !== null && password.length <= ctx.password.config.maxPasswordLength && (await ctx.password.verify({ hash, password }));
    if (!right) return { error: "wrong_password", status: 403 };
    await rateLimitStore.reset(key);
    return null;
  }

  /**
   * Changes the limits of the signed-in User, for all their sessions at once. Lengthening one needs a proof:
   * the password, or a recent sign-in for a User without password. Not to be called when limits are imposed.
   */
  async function changeLimits(
    of: CurrentSession,
    patch: { sessionIdle?: SessionIdle; sessionMax?: SessionMax },
    password: string | undefined,
  ): Promise<{ ok: true; session: Awaited<ReturnType<typeof status>> } | ({ ok: false } & LimitsRefusal)> {
    const userId = of.user.id;
    const apply = (from: SessionLimits): SessionLimits => ({ idle: patch.sessionIdle ?? from.idle, max: patch.sessionMax ?? from.max });
    const confirm = passwordLogin && (await hasPassword(userId)) ? "password" : "recent";

    // The password is checked before taking any lock; what it allows is decided again under the lock.
    let proven = false;
    if (confirm === "recent") proven = Date.now() - of.createdAt.getTime() < RECENT_SIGN_IN_MS;
    else if (password && lengthensSession(of.limits, apply(of.limits))) {
      const refusal = await checkPassword(userId, password);
      if (refusal) return { ok: false, ...refusal };
      proven = true;
    }

    const outcome = await database.db.transaction(async (tx): Promise<SessionLimits | LimitsRefusal> => {
      const [owner] = await tx.select({ preferences: user.preferences }).from(user).where(eq(user.id, userId)).for("update");
      const before = limitsFor(owner.preferences);
      const after = apply(before);
      if (!proven && lengthensSession(before, after)) {
        return { error: confirm === "password" ? "password_required" : "recent_sign_in_required", status: 403 };
      }
      const now = new Date();
      // Sessions already over go first: longer limits must not bring one back.
      await tx
        .delete(session)
        .where(and(eq(session.userId, userId), or(lte(session.expiresAt, now), sql`${sessionEndSql(before)} <= ${now.toISOString()}::timestamp`)));
      const [alive] = await tx.select({ id: session.id }).from(session).where(eq(session.id, of.id));
      if (!alive) return { error: "unauthorized", status: 401 };
      await tx
        .update(user)
        .set({ preferences: sql`${user.preferences} || ${JSON.stringify({ sessionIdle: after.idle, sessionMax: after.max })}::jsonb` })
        .where(eq(user.id, userId));
      await tx.update(session).set({ expiresAt: sessionEndSql(after) }).where(eq(session.userId, userId));
      return after;
    });
    if ("error" in outcome) return { ok: false, ...outcome };
    return { ok: true, session: await status({ ...of, limits: outcome }) };
  }

  /** The open sessions of the signed-in User, this one first, then by last activity. Never their token. */
  async function list(of: CurrentSession): Promise<OpenSession[]> {
    const rows = await database.db
      .select({
        id: session.id,
        userAgent: session.userAgent,
        ipAddress: session.ipAddress,
        createdAt: session.createdAt,
        lastActivityAt: session.lastActivityAt,
      })
      .from(session)
      .where(and(eq(session.userId, of.user.id), ...live(of.limits, new Date())))
      .orderBy(desc(sql`${session.id} = ${of.id}`), desc(session.lastActivityAt), desc(session.createdAt));
    return rows.map(({ id, userAgent, ipAddress, createdAt, lastActivityAt }) => ({
      id,
      current: id === of.id,
      ...describeClient(userAgent),
      ipAddress: ipAddress || null,
      createdAt: createdAt.toISOString(),
      lastActivityAt: lastActivityAt.toISOString(),
    }));
  }

  type Transaction = Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];

  /**
   * Runs `work` with the user row locked, once the session of the caller is seen to be still alive: one just closed
   * closes nothing, and two cannot close each other at once. Null when it is over.
   */
  function whileSignedIn<T>(of: CurrentSession, work: (tx: Transaction, limits: SessionLimits) => Promise<T>): Promise<T | null> {
    return database.db.transaction(async (tx) => {
      const [owner] = await tx.select({ preferences: user.preferences }).from(user).where(eq(user.id, of.user.id)).for("update");
      if (!owner) return null;
      const limits = limitsFor(owner.preferences, imposed);
      const [alive] = await tx
        .select({ id: session.id })
        .from(session)
        .where(and(eq(session.id, of.id), ...live(limits, new Date())));
      return alive ? work(tx, limits) : null;
    });
  }

  /** Closes another open session of the signed-in User. */
  async function close(of: CurrentSession, id: string) {
    const outcome = await whileSignedIn(of, async (tx, limits) => {
      const closed = await tx
        .delete(session)
        .where(and(eq(session.id, id), ne(session.id, of.id), eq(session.userId, of.user.id), ...live(limits, new Date())))
        .returning({ id: session.id });
      return closed.length > 0 ? ("closed" as const) : ("not_found" as const);
    });
    return outcome ?? "unauthorized";
  }

  /** Closes every session of the signed-in User but this one; false when this one is over. */
  async function closeOthers(of: CurrentSession) {
    const outcome = await whileSignedIn(of, async (tx) => {
      await tx.delete(session).where(and(eq(session.userId, of.user.id), ne(session.id, of.id)));
      return true;
    });
    return outcome !== null;
  }

  return { current, status, recordActivity, changeLimits, hasPassword, list, close, closeOthers };
}

export type Sessions = ReturnType<typeof createSessions>;
