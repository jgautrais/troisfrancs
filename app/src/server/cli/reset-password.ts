import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, type Database } from "../db";
import { account, session, user } from "../db/schema";
import { isValidPassword } from "../password";

export type ResetResult = { ok: true; password: string } | { ok: false; error: "unknown_email" | "invalid_password" };

/** Sets a new password (generated when none is given) and signs the user out everywhere. */
export async function runResetPassword(database: Database, email: string, password?: string): Promise<ResetResult> {
  const chosen = password ?? randomBytes(15).toString("base64url");
  if (!isValidPassword(chosen)) return { ok: false, error: "invalid_password" };
  const [found] = await database.db.select({ id: user.id }).from(user).where(eq(user.email, email.trim().toLowerCase()));
  if (!found) return { ok: false, error: "unknown_email" };
  const hash = await hashPassword(chosen);
  await database.db.transaction(async (tx) => {
    const updated = await tx.update(account).set({ password: hash, updatedAt: new Date() })
      .where(and(eq(account.userId, found.id), eq(account.providerId, "credential")))
      .returning({ id: account.id });
    // An account that only signs in through a provider has no password yet: give it one.
    if (updated.length === 0) {
      await tx.insert(account).values({ id: crypto.randomUUID(), accountId: found.id, providerId: "credential", userId: found.id, password: hash });
    }
    await tx.delete(session).where(eq(session.userId, found.id));
  });
  return { ok: true, password: chosen };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const fromStdin = args.includes("--password-stdin");
  const email = args.find((a) => !a.startsWith("--"));
  if (!email) {
    console.error("Usage: bun run user:reset-password <email> [--password-stdin]");
    process.exit(2);
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exit(2);
  }
  const given = fromStdin ? (await Bun.stdin.text()).replace(/\r?\n$/, "") : undefined;
  const database = createDb(url);
  try {
    const result = await runResetPassword(database, email, given);
    if (!result.ok) {
      console.error(
        result.error === "unknown_email"
          ? `No account has the email ${email}.`
          : "The password must have 10 to 128 characters.",
      );
      process.exit(1);
    }
    console.log(`Password updated for ${email}; all their sessions are closed.`);
    if (given === undefined) console.log(`New password: ${result.password}`);
  } finally {
    await database.close();
  }
}
