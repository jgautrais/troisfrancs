import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export interface DatabaseOptions {
  /** Seconds to wait for a connection before giving up. */
  connectTimeout?: number;
}

export function createDb(url: string, { connectTimeout = 10 }: DatabaseOptions = {}) {
  const client = postgres(url, { connect_timeout: connectTimeout, onnotice: () => {} });
  const db = drizzle(client, { schema });
  return {
    db,
    /** Runs a trivial query; rejects when the database is unreachable. */
    async ping() {
      await client`select 1`;
    },
    close: () => client.end(),
  };
}

export type Database = ReturnType<typeof createDb>;
