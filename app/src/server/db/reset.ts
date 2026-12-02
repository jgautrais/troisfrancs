import { sql } from "drizzle-orm";
import { createDb, type Database } from "./index";
import { runMigrations } from "./migrate";
import { runSeed } from "./seed";

/**
 * Development and previews only: erases the whole database, recreates the tables from the migrations and
 * loads the sample data again, so an existing preview gets the newest fixtures. Refuses in production.
 */
export async function runReset(database: Database, nodeEnv = process.env.NODE_ENV) {
  if (nodeEnv === "production") {
    throw new Error("Refusing to reset: NODE_ENV is production");
  }
  await database.db.execute(sql`drop schema if exists public cascade`);
  await database.db.execute(sql`drop schema if exists drizzle cascade`);
  await database.db.execute(sql`create schema public`);
  await runMigrations(database);
  await runSeed(database, nodeEnv);
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const database = createDb(url);
  try {
    await runReset(database);
    console.log("Database reset and sample data loaded (sample@example.com / sample-password). Sign in again.");
  } finally {
    await database.close();
  }
}
