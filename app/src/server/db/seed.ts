import { eq } from "drizzle-orm";
import { createAccount, createAuth } from "../auth";
import { createDb, type Database } from "./index";
import { user } from "./schema";

export const SEED_USER = { name: "Sample User", email: "sample@example.com", password: "sample-password" } as const;

/** Sample data for development and previews: one account with known credentials. */
export async function runSeed(database: Database, nodeEnv = process.env.NODE_ENV) {
  if (nodeEnv === "production") {
    throw new Error("Refusing to seed: NODE_ENV is production");
  }
  const existing = await database.db.select({ id: user.id }).from(user).where(eq(user.email, SEED_USER.email));
  if (existing.length > 0) return;
  const auth = createAuth({ database, baseUrl: "http://localhost:3000", secret: "seed-only-secret-seed-only-secret-00" });
  await createAccount(auth, { ...SEED_USER, role: "user" });
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const database = createDb(url);
  try {
    await runSeed(database);
    console.log(`Sample account: ${SEED_USER.email} / ${SEED_USER.password}`);
  } finally {
    await database.close();
  }
}
