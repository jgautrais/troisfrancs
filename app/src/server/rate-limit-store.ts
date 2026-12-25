import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Database } from "./db";

const SIGN_IN_PATH = "/sign-in/email";

/** Key of the counter of password sign-in attempts from one client address (the library's `<ip>|<path>`). */
export const signInRateLimitKey = (ip: string) => `${ip}|${SIGN_IN_PATH}`;

const CURRENT_PASSWORD_PATH = "/current-password";

/**
 * Key of the one counter of attempts of a User at their current password, whatever asks for it
 * (changing the password, lengthening sessions).
 */
export const currentPasswordRateLimitKey = (userId: string) => `${userId}|${CURRENT_PASSWORD_PATH}`;

/** Attempts at the current password allowed per User. */
const CURRENT_PASSWORD_ATTEMPTS = { window: 60, max: 5 };

/** Counters of password guesses: one attempt too many starts a long block. */
const guesses = (key: string) => key.endsWith(`|${SIGN_IN_PATH}`) || key.endsWith(`|${CURRENT_PASSWORD_PATH}`);

/** No other key starts like this: the others start with a client address or a user id. */
const ADDRESS_PREFIX = "sign-in-address|";

/**
 * Key of the counter of failed sign-ins on one e-mail address, however it is typed. Hashed: what is typed in
 * that field is not always an address (a password, sometimes).
 */
export const signInAddressRateLimitKey = (email: string) =>
  ADDRESS_PREFIX + createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

/** Failures on an address that make nobody wait. */
const FREE_FAILURES = 10;
/** Attempts that pass between two waits, past the free failures. */
const ATTEMPTS_PER_WAIT = 3;
/** Longest wait between two groups of attempts on an address: there is never a block, anybody could cause it. */
const MAX_DELAY_SECONDS = 60;
/** An address without a new failure for this long is forgotten. */
const ADDRESS_MEMORY_MS = 60 * 60_000;

/**
 * Wait after the last failure before the next attempt: 1 s after the eleventh, then, each time a group of attempts
 * has failed, twice as long, up to the maximum. None inside a group.
 */
const delayMs = (failures: number) => {
  const past = failures - FREE_FAILURES - 1;
  if (past < 0 || past % ATTEMPTS_PER_WAIT !== 0) return 0;
  return Math.min(2 ** (past / ATTEMPTS_PER_WAIT), MAX_DELAY_SECONDS) * 1000;
};

export type RateLimitStore = ReturnType<typeof createRateLimitStore>;

/**
 * Rate limit counters kept in the `rate_limit` table (shared by every app instance, survive restarts).
 * Allows `rule.max` requests per `rule.window` seconds, then refuses until the window ends.
 * Password attempts (sign-in, current password) are stricter: the request after `max` is refused and starts a
 * block of `blockSeconds` during which every request is refused. A successful one calls `reset`.
 * Sign-ins are also counted per e-mail address, with a growing delay instead of a block.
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

    /**
     * Counts an attempt of a User at their current password, before it is checked; a right one calls `reset` on
     * `currentPasswordRateLimitKey`. `retryAfter` is the wait of a refused attempt.
     */
    async consumeCurrentPassword(userId: string) {
      const { allowed, retryAfter } = await this.consume(currentPasswordRateLimitKey(userId), CURRENT_PASSWORD_ATTEMPTS);
      return { allowed, retryAfter: retryAfter ?? CURRENT_PASSWORD_ATTEMPTS.window };
    },

    /**
     * Counts a sign-in attempt on an address before its password is checked, so that simultaneous attempts
     * cannot all pass. It stays counted as a failure unless the sign-in succeeds (`reset`). An attempt made
     * too early is refused, not counted, and postpones nothing.
     */
    async consumeSignInAddress(email: string) {
      const key = signInAddressRateLimitKey(email);
      return db.transaction(async (tx) => {
        // The update of an existing row changes nothing: it locks it, against other attempts and the cleanup.
        const rows = (await tx.execute(
          sql`insert into rate_limit (id, key, count, last_request) values (${crypto.randomUUID()}, ${key}, 0, 0)
              on conflict (key) do update set key = excluded.key returning count, last_request`,
        )) as unknown as { count: number; last_request: string | number }[];
        const last = Number(rows[0].last_request);
        const now = Date.now();
        const failures = now - last >= ADDRESS_MEMORY_MS ? 0 : Number(rows[0].count);
        const wait = last + delayMs(failures) - now;
        if (wait > 0) return { allowed: false, retryAfter: Math.ceil(wait / 1000) };
        await tx.execute(sql`update rate_limit set count = ${failures + 1}, last_request = ${now} where key = ${key}`);
        return { allowed: true, retryAfter: null };
      });
    },

    /** Forgets the counter of a key (a successful sign-in). */
    async reset(key: string) {
      await db.execute(sql`delete from rate_limit where key = ${key}`);
    },
  };

  /** The counters of addresses are kept as long as they are remembered, the others for `olderThanMs`. */
  async function prune(olderThanMs: number) {
    const now = Date.now();
    const address = `${ADDRESS_PREFIX}%`;
    await db
      .execute(
        sql`delete from rate_limit where (key not like ${address} and last_request < ${now - olderThanMs})
            or (key like ${address} and last_request < ${now - ADDRESS_MEMORY_MS})`,
      )
      .catch(() => undefined);
  }
}
