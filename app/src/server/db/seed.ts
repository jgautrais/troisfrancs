import { createDb, type Database } from "./index";

/** Sample data for development and previews. Nothing to seed yet. */
export async function runSeed(_database: Database, nodeEnv = process.env.NODE_ENV) {
  if (nodeEnv === "production") {
    throw new Error("Refusing to seed: NODE_ENV is production");
  }
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const database = createDb(url);
  try {
    await runSeed(database);
  } finally {
    await database.close();
  }
}
