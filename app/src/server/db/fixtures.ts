import type { PgTable } from "drizzle-orm/pg-core";
import type { Auth } from "../auth";
import { createAccount } from "../auth";
import type { Database } from "./index";
import { appSettings } from "./schema";

/**
 * A date written relative to the day the fixtures are loaded, so that sample data always looks recent.
 * `$days` is an offset in days (negative: in the past); `$time` ("HH:MM", UTC) sets the time of day,
 * midnight UTC by default; `$as: "date"` gives a "YYYY-MM-DD" string for a `date` column instead of a `Date`.
 */
export interface RelativeDate {
  $days: number;
  $time?: string;
  $as?: "date";
}

export interface FixtureAccount {
  name: string;
  email: string;
  password: string;
  role: "admin" | "user";
}

/**
 * A set of sample data. `tables` maps a SQL table name to rows keyed by column property names (as in
 * `schema.ts`); any value can be a {@link RelativeDate}. `accounts` go through the authentication library
 * (password hashing), before the tables, so a row can reference them.
 */
export interface FixtureSet {
  accounts?: FixtureAccount[];
  tables?: Record<string, Record<string, unknown>[]>;
}

/** Tables a fixture set may fill. Register each new business table here. */
export const FIXTURE_TABLES: Record<string, PgTable> = {
  app_settings: appSettings,
};

const DAY_MS = 86_400_000;

export function isRelativeDate(value: unknown): value is RelativeDate {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "$days" in value;
}

/** Resolves one relative date against `today` (only its UTC calendar day matters). */
export function resolveRelativeDate(value: RelativeDate, today: Date): Date | string {
  if (!Number.isInteger(value.$days)) throw new Error(`Fixture date: $days must be an integer, got ${String(value.$days)}`);
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  let at = midnight + value.$days * DAY_MS;
  if (value.$time !== undefined) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.$time);
    if (!match) throw new Error(`Fixture date: $time must be HH:MM, got "${value.$time}"`);
    at += (Number(match[1]) * 60 + Number(match[2])) * 60_000;
  }
  const date = new Date(at);
  return value.$as === "date" ? date.toISOString().slice(0, 10) : date;
}

/** Replaces every relative date found in a value (objects and arrays are walked) with a concrete one. */
export function resolveDates(value: unknown, today: Date): unknown {
  if (isRelativeDate(value)) return resolveRelativeDate(value, today);
  if (Array.isArray(value)) return value.map((item) => resolveDates(item, today));
  if (typeof value === "object" && value !== null && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveDates(v, today)]));
  }
  return value;
}

export interface LoadOptions {
  /** The day the relative dates count from; default: now. */
  today?: Date;
  /** Needed when the set has accounts. */
  auth?: Auth;
}

/** Inserts a fixture set, resolving its relative dates. Does not empty anything first. */
export async function loadFixtures(database: Database, set: FixtureSet, { today = new Date(), auth }: LoadOptions = {}) {
  const tables = Object.entries(set.tables ?? {});
  for (const [name] of tables) {
    if (!(name in FIXTURE_TABLES)) throw new Error(`Fixtures: unknown table "${name}"`);
  }
  if (set.accounts?.length && !auth) throw new Error("Fixtures: accounts need an auth instance");
  for (const account of set.accounts ?? []) await createAccount(auth!, account);
  for (const [name, rows] of tables) {
    if (rows.length > 0) await database.db.insert(FIXTURE_TABLES[name]).values(resolveDates(rows, today) as Record<string, unknown>[]);
  }
}
