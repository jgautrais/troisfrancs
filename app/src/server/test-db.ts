import postgres from "postgres";

/** Postgres server the tests run against (a real one, no mocks). */
export const serverUrl = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";

/** Creates an empty, uniquely named database and returns its URL plus a cleanup function. */
export async function createTestDatabase() {
  const name = `tf_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = postgres(serverUrl, { max: 1 });
  await admin.unsafe(`create database ${name}`);
  await admin.end();
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    async drop() {
      const conn = postgres(serverUrl, { max: 1 });
      await conn.unsafe(`drop database if exists ${name} with (force)`);
      await conn.end();
    },
  };
}
