import { sql } from "drizzle-orm";
import type { Database } from "./db";

const SIGN_IN_PATH = "/sign-in/email";

/** Key of the counter of password sign-in attempts from one client address (the library's `<ip>|<path>`). */
export const signInRateLimitKey = (ip: string) => `${ip}|${SIGN_IN_PATH}`;

const SESSION_LIMITS_PATH = "/session-limits";

/** Key of the counter of password attempts of one User to lengthen their sessions. */
export const sessionLimitsRateLimitKey = (userId: string) => `${userId}|${SESSION_LIMITS_PATH}`;

/** Counters of password guesses: one attempt too many starts a long block. */
const guesses = (key: string) => key.endsWith(`|${SIGN_IN_PATH}`) || key.endsWith(`|${SESSION_LIMITS_PATH}`);

export type RateLimitStore = ReturnType<typeof createRateLimitStore>;

/**
 * Rate limit counters kept in the `rate_limit` table (shared by every app instance, survive restarts).
 * Allows `rule.max` requests per `rule.window` seconds, then refuses until the window ends.
 * Password attempts (sign-in, lengthening sessions) are stricter: the request after `max` is refused and starts a
 * block of `blockSeconds` during which every request is refused. A successful one calls `reset`.
 */
export function createRateLimitStore({ db }: Database, blockSeconds: number) {
  return {
    async consume(key: string, rule: { window: number; max: number }) {
      const windowMs = rule.window * 1000;
      const blockMs = guesses(key) ? blockSeconds * 1000 : 0;
      const decision = await db.transaction(async (tx) => {
        await tx.execute(
          sql`insert into rate_limit (id, key, count, last_request) values (${crypto.randomUUID()}, ${key}, 0, 0) on conflict (key) do nothing`,
        );
        const rows = (await tx.execute(
          sql`select count, last_request from rate_limit where key = ${key} for update`,
        )) as unknown as { count: number; last_request: string | number }[];
        const count = Number(rows[0].count);
        const last = Number(rows[0].last_request);
        const now = Date.now();
        const blocked = blockMs > 0 && count > rule.max;

        if (blocked && now - last < blockMs) {
          return { allowed: false, retryAfter: Math.ceil((last + blockMs - now) / 1000) };
        }
        if (blocked || now - last >= windowMs) {
          await tx.execute(sql`update rate_limit set count = 1, last_request = ${now} where key = ${key}`);
          return { allowed: true, retryAfter: null, rolled: true };
        }
        if (count >= rule.max) {
          if (blockMs === 0) return { allowed: false, retryAfter: Math.ceil((last + windowMs - now) / 1000) };
          // One too many inside the window: start the block.
          await tx.execute(sql`update rate_limit set count = ${rule.max + 1}, last_request = ${now} where key = ${key}`);
          return { allowed: false, retryAfter: blockSeconds };
        }
        await tx.execute(sql`update rate_limit set count = count + 1, last_request = ${now} where key = ${key}`);
        return { allowed: true, retryAfter: null };
      });
      // Counters nobody can still be waiting on are dropped, so the table does not grow forever.
      if (decision.allowed) await prune(Math.max(windowMs, blockSeconds * 1000));
      return { allowed: decision.allowed, retryAfter: decision.retryAfter };
    },

    /** Forgets the counter of a key (a successful sign-in). */
    async reset(key: string) {
      await db.execute(sql`delete from rate_limit where key = ${key}`);
    },
  };

  async function prune(olderThanMs: number) {
    await db
      .execute(sql`delete from rate_limit where last_request < ${Date.now() - olderThanMs}`)
      .catch(() => undefined);
  }
}
