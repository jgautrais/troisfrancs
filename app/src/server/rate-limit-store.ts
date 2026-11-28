import { sql } from "drizzle-orm";
import type { Database } from "./db";

/**
 * Rate limit counters kept in the `rate_limit` table (shared by every app instance, survive restarts).
 * Allows `rule.max` requests per `rule.window` seconds; the request after that is refused and
 * starts a block of `blockSeconds` during which every request is refused.
 */
export function createRateLimitStore({ db }: Database, blockSeconds: number) {
  return {
    async consume(key: string, rule: { window: number; max: number }) {
      const windowMs = rule.window * 1000;
      const blockMs = blockSeconds * 1000;
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`insert into rate_limit (id, key, count, last_request) values (${crypto.randomUUID()}, ${key}, 0, 0) on conflict (key) do nothing`,
        );
        const rows = (await tx.execute(
          sql`select count, last_request from rate_limit where key = ${key} for update`,
        )) as unknown as { count: number; last_request: string | number }[];
        const count = Number(rows[0].count);
        const last = Number(rows[0].last_request);
        const now = Date.now();
        const blocked = count > rule.max;

        if (blocked && now - last < blockMs) {
          return { allowed: false, retryAfter: Math.ceil((last + blockMs - now) / 1000) };
        }
        if (blocked || now - last >= windowMs) {
          await tx.execute(sql`update rate_limit set count = 1, last_request = ${now} where key = ${key}`);
          return { allowed: true, retryAfter: null };
        }
        if (count >= rule.max) {
          // One too many inside the window: start the block.
          await tx.execute(sql`update rate_limit set count = ${rule.max + 1}, last_request = ${now} where key = ${key}`);
          return { allowed: false, retryAfter: blockSeconds };
        }
        await tx.execute(sql`update rate_limit set count = count + 1, last_request = ${now} where key = ${key}`);
        return { allowed: true, retryAfter: null };
      });
    },
  };
}
