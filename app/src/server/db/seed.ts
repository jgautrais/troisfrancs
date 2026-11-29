import { eq } from "drizzle-orm";
import { createAuth } from "../auth";
import { devFixtures, SEED_USER } from "./dev-fixtures";
import { loadFixtures } from "./fixtures";
import { createDb, type Database } from "./index";
import { user } from "./schema";

export { SEED_USER };

/** Sample data for development and previews: the dev fixture set (an account with known credentials). */
export async function runSeed(database: Database, nodeEnv = process.env.NODE_ENV) {
  if (nodeEnv === "production") {
    throw new Error("Refusing to seed: NODE_ENV is production");
  }
  const existing = await database.db.select({ id: user.id }).from(user).where(eq(user.email, SEED_USER.email));
  if (existing.length > 0) return;
  const auth = createAuth({ database, baseUrl: "http://localhost:3000", secret: "seed-only-secret-seed-only-secret-00" });
  await loadFixtures(database, devFixtures, { auth });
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
