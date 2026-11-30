import type { PgTable } from "drizzle-orm/pg-core";
import type { Auth } from "../auth";
import { createAccount } from "../auth";
import type { Database } from "./index";
import { inArray } from "drizzle-orm";
import { appSettings, financialAccount, user, workspace, workspaceMember } from "./schema";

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

/** Reference to an account of the set, by e-mail: replaced by the user id once the accounts exist. */
export interface UserRef {
  $user: string;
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

/**
 * Tables a fixture set may fill, in loading order (parents before children). Register each new business
 * table here, together with its isolation test (see `workspaces.test.ts`): a row of a table scoped to a
 * workspace carries its `workspace_id`, which must be a workspace of the set or one that already exists.
 *
 * Workspaces: `createAccount` gives every account of the set a Default workspace first. The rule is that the
 * loader leaves it as it is and the set only lists the other workspaces (with their `workspace_member` rows,
 * the user written `{ $user: "<e-mail>" }`). A set therefore never describes the Default workspace, and
 * loading it never duplicates it.
 */
export const FIXTURE_TABLES: Record<string, PgTable> = {
  app_settings: appSettings,
  workspace,
  workspace_member: workspaceMember,
  financial_account: financialAccount,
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

function isUserRef(value: unknown): value is UserRef {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "$user" in value;
}

/** Replaces every `{ $user }` reference with the id of the account of that e-mail. */
function resolveUsers(value: unknown, ids: Map<string, string>): unknown {
  if (isUserRef(value)) {
    const id = ids.get(value.$user.toLowerCase());
    if (!id) throw new Error(`Fixtures: no account "${value.$user}" to reference`);
    return id;
  }
  if (Array.isArray(value)) return value.map((item) => resolveUsers(item, ids));
  if (typeof value === "object" && value !== null && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveUsers(v, ids)]));
  }
  return value;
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
  const order = Object.keys(FIXTURE_TABLES);
  const tables = Object.entries(set.tables ?? {}).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  for (const [name] of tables) {
    if (!(name in FIXTURE_TABLES)) throw new Error(`Fixtures: unknown table "${name}"`);
  }
  if (set.accounts?.length && !auth) throw new Error("Fixtures: accounts need an auth instance");
  // Checked before anything is inserted: a membership of a workspace that exists nowhere is a mistake in the set.
  const listed = new Set((set.tables?.workspace ?? []).map((row) => row.id));
  const wanted = (set.tables?.workspace_member ?? []).map((row) => row.workspaceId).filter((id): id is string => typeof id === "string" && !listed.has(id));
  if (wanted.length > 0) {
    const known = new Set((await database.db.select({ id: workspace.id }).from(workspace).where(inArray(workspace.id, wanted))).map((r) => r.id));
    const orphan = wanted.find((id) => !known.has(id));
    if (orphan !== undefined) throw new Error(`Fixtures: workspace_member references workspace "${orphan}", which is not a workspace of the set or of the database`);
  }
  for (const row of set.tables?.workspace_member ?? []) {
    if (typeof row.workspaceId !== "string") throw new Error("Fixtures: workspace_member needs a workspaceId");
  }
  // Accounts of the set, or already in the database (the reset of a shared instance creates its own first).
  const ids = new Map<string, string>();
  for (const row of await database.db.select({ id: user.id, email: user.email }).from(user)) ids.set(row.email.toLowerCase(), row.id);
  const prepare = (known: Map<string, string>) =>
    tables.map(([name, rows]) => [name, resolveDates(resolveUsers(rows, known), today) as Record<string, unknown>[]] as const);
  // Every reference and date is checked before the first insert (accounts included): the ids of the accounts to
  // create are not known yet, so a placeholder stands for them.
  const expected = new Map(ids);
  for (const account of set.accounts ?? []) expected.set(account.email.trim().toLowerCase(), "pending");
  prepare(expected);
  for (const account of set.accounts ?? []) {
    const created = await createAccount(auth!, account);
    ids.set(created.email.toLowerCase(), created.id);
  }
  for (const [name, rows] of prepare(ids)) {
    if (rows.length > 0) await database.db.insert(FIXTURE_TABLES[name]).values(rows);
  }
}
