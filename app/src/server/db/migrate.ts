import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Database } from "./index";

const migrationsFolder = new URL("../../../drizzle", import.meta.url).pathname;

/** Applies the pending migrations; already applied ones are skipped. */
export async function runMigrations({ db }: Database) {
  await migrate(db, { migrationsFolder });
}
