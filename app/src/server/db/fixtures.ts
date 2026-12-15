import type { PgTable } from "drizzle-orm/pg-core";
import type { Auth } from "../auth";
import { createAccount } from "../auth";
import type { Database } from "./index";
import { eq, inArray } from "drizzle-orm";
import { isCurrencyCode } from "../../shared/currency";
import { isValidMinor } from "../../shared/money";
import { generateId } from "../ids";
import { isSwatch } from "../swatches";
import { cleanName } from "../workspaces/service";
import { defaultWorkspaceName } from "../workspaces";
import { foldName } from "../../web/lib/unaccent";
import { createScope } from "../workspaces/scoped";
import { createRepeatedTransfer, createTransfer } from "../workspaces/transfers";
import { createSchedule } from "../workspaces/schedules";
import { appSettings, category, financialAccount, operation, payee, subcategory, user, workspace, workspaceMember } from "./schema";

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
  /**
   * Transfers between two accounts of a workspace, created by the transfer service after the tables (never by two
   * independent operations): `workspaceId` (name or id), `sourceAccountId` and `targetAccountId` as `{ $account: name }`,
   * `amount` (absolute, minor units), `date` (a relative date with `$as: "date"`), `description` and `cleared` (optional), and `repeat` (optional: `{ frequency, interval?, estimated? }`, the first date is the start of a Schedule of Transfers; every Occurrence dated 3 days before the day of loading or earlier is pointed).
   * A refused transfer fails the whole load.
   */
  transfers?: Record<string, unknown>[];
  /**
   * Recurring operations, created by the Schedule service after the tables, so that their Occurrences exist exactly as in
   * production (every slot from `startDate` up to the horizon of `today`, which the daily refill extends afterwards):
   * `workspaceId` (name or id), `accountId` as `{ $account: name }`, `startDate` (a relative date with `$as: "date"`),
   * `amount` (signed, minor units), `frequency`, `interval`, `estimated` (default of the Occurrences), `description`, and
   * optionally `payeeId` `{ $payee }`, `categoryId` `{ $category }` and `subcategoryId` `{ $subcategory }`. Every Occurrence
   * dated 3 days before the day of loading or earlier (as for operations) is then pointed, and an estimated one confirmed by it. A refused Schedule fails the whole load.
   */
  schedules?: Record<string, unknown>[];
  /**
   * Budgets, written after the Schedules straight through the Budget queries (the service refuses a past start month, a
   * sample needs past months to show consumption): `workspaceId` (name or id), `category` (name) and optionally `subcategory`
   * (name, in that category: the Budget is then the subcategory's), `currency`, `period`, and `revisions`: at least one,
   * each `{ month, amount, active?, projected?, account? }` with `month` an offset in months from the month of loading
   * (negative: in the past) and `account` an account name (needed when projected). The first revision is the start month.
   */
  budgets?: Record<string, unknown>[];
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
  category,
  subcategory,
  payee,
  operation,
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

/** Reference to a workspace of the set (or of the database) by name, resolved to its id once the workspaces exist. */
export interface WorkspaceRef {
  $workspace: string;
}

const isWorkspaceRef = (value: unknown): value is WorkspaceRef =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "$workspace" in value;

/**
 * Checks the `financial_account` rows of a set with the rules of the API: name of 1 to 40 characters, unique per
 * workspace regardless of case, palette key, ISO currency code, integer opening balance within bounds.
 */
export function validateFinancialAccounts(rows: Record<string, unknown>[]) {
  const seen = new Set<string>();
  for (const row of rows) {
    const label = `financial_account "${String(row.name)}"`;
    const name = cleanName(row.name);
    if (!name) throw new Error(`Fixtures: ${label}: invalid name`);
    if (!isSwatch(row.color)) throw new Error(`Fixtures: ${label}: invalid color`);
    if (!isCurrencyCode(row.currency)) throw new Error(`Fixtures: ${label}: invalid currency`);
    if (!isValidMinor(row.openingBalance)) throw new Error(`Fixtures: ${label}: opening balance must be an integer in minor units within bounds`);
    const owner = isWorkspaceRef(row.workspaceId) ? `ref:${row.workspaceId.$workspace}` : `id:${String(row.workspaceId)}`;
    if (owner === "id:undefined") throw new Error(`Fixtures: ${label}: needs a workspaceId`);
    const key = `${owner}\0${name.toLowerCase()}`;
    if (seen.has(key)) throw new Error(`Fixtures: ${label}: name already used in the workspace`);
    seen.add(key);
  }
}

/** Reference to a financial account of the same workspace by name (case-insensitive), or by id when a string. */
export interface AccountRef {
  $account: string;
}

const isAccountRef = (value: unknown): value is AccountRef =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "$account" in value;

/**
 * Checks the `operation` rows of a set with the rules of the service: non-zero integer amount within bounds, valid
 * calendar day, description of 1 to 200 characters once trimmed (optional with a payee, but one of the two is needed),
 * a workspace and an account.
 */
export function validateOperations(rows: Record<string, unknown>[]) {
  rows.forEach((row, i) => {
    const label = `operation #${i + 1}`;
    if (!isValidMinor(row.amount) || row.amount === 0) throw new Error(`Fixtures: ${label}: amount must be a non-zero integer in minor units within bounds`);
    const day = typeof row.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? new Date(`${row.date}T00:00:00Z`) : undefined;
    if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== row.date) throw new Error(`Fixtures: ${label}: date must be a valid YYYY-MM-DD day`);
    const noDescription = row.description === undefined || row.description === null;
    if (noDescription && row.payeeId === undefined) throw new Error(`Fixtures: ${label}: needs a description or a payeeId`);
    if (!noDescription) {
      const description = typeof row.description === "string" ? row.description.trim() : "";
      if (description.length < 1 || description.length > 200) throw new Error(`Fixtures: ${label}: description must have 1 to 200 characters`);
    }
    if (row.workspaceId === undefined) throw new Error(`Fixtures: ${label}: needs a workspaceId`);
    if (row.accountId === undefined) throw new Error(`Fixtures: ${label}: needs an accountId`);
    if (row.cleared !== undefined && typeof row.cleared !== "boolean") throw new Error(`Fixtures: ${label}: cleared must be a boolean`);
  });
}

/** Reference to a category of the same workspace by name (case and accents ignored), in the set or stored. */
export interface CategoryRef {
  $category: string;
}

/** Reference to a subcategory by name, among those of the category the same row names with `categoryId`. */
export interface SubcategoryRef {
  $subcategory: string;
}

const isCategoryRef = (value: unknown): value is CategoryRef =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "$category" in value;
const isSubcategoryRef = (value: unknown): value is SubcategoryRef =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "$subcategory" in value;

/** Reference to a payee of the same workspace by name (case and accents ignored), in the set or stored. */
export interface PayeeRef {
  $payee: string;
}

const isPayeeRef = (value: unknown): value is PayeeRef =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "$payee" in value;

/** Same rule as the unique indexes of `category`, `subcategory` and `payee`: the database fold, on the name as the API stores it. */
const nameKey = (name: string) => foldName(name.trim().replace(/\s+/g, " ").normalize("NFC"));

/** Checks the `category` and `subcategory` rows of a set: 1 to 50 characters, palette key, names unique like the indexes. */
export function validateCategories(categories: Record<string, unknown>[], subcategories: Record<string, unknown>[]) {
  const owner = (row: Record<string, unknown>) => (isWorkspaceRef(row.workspaceId) ? `ref:${row.workspaceId.$workspace}` : `id:${String(row.workspaceId)}`);
  const check = (label: string, row: Record<string, unknown>) => {
    const name = cleanCategoryName(row.name);
    if (!name) throw new Error(`Fixtures: ${label}: name must have 1 to 50 characters`);
    if (row.workspaceId === undefined) throw new Error(`Fixtures: ${label}: needs a workspaceId`);
    return name;
  };
  const seen = new Set<string>();
  for (const row of categories) {
    const label = `category "${String(row.name)}"`;
    const name = check(label, row);
    if (!isSwatch(row.swatch)) throw new Error(`Fixtures: ${label}: invalid swatch`);
    const key = `${owner(row)}\0${nameKey(name)}`;
    if (seen.has(key)) throw new Error(`Fixtures: ${label}: name already used in the workspace`);
    seen.add(key);
  }
  const seenSub = new Set<string>();
  for (const row of subcategories) {
    const label = `subcategory "${String(row.name)}"`;
    const name = check(label, row);
    if (!isCategoryRef(row.categoryId)) throw new Error(`Fixtures: ${label}: categoryId must be { $category: name }`);
    const key = `${owner(row)}\0${nameKey(row.categoryId.$category)}\0${nameKey(name)}`;
    if (seenSub.has(key)) throw new Error(`Fixtures: ${label}: name already used in the category`);
    seenSub.add(key);
  }
}

/** Checks the `payee` rows of a set: 1 to 100 characters once trimmed, names unique per workspace like the index. */
export function validatePayees(rows: Record<string, unknown>[]) {
  const seen = new Set<string>();
  for (const row of rows) {
    const label = `payee "${String(row.name)}"`;
    const name = cleanPayeeName(row.name);
    if (!name) throw new Error(`Fixtures: ${label}: name must have 1 to 100 characters`);
    if (row.workspaceId === undefined) throw new Error(`Fixtures: ${label}: needs a workspaceId`);
    const owner = isWorkspaceRef(row.workspaceId) ? `ref:${row.workspaceId.$workspace}` : `id:${String(row.workspaceId)}`;
    const key = `${owner}\0${nameKey(name)}`;
    if (seen.has(key)) throw new Error(`Fixtures: ${label}: name already used in the workspace`);
    seen.add(key);
  }
}

function cleanPayeeName(value: unknown): string | undefined {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ").normalize("NFC") : "";
  return name.length >= 1 && name.length <= 100 ? name : undefined;
}

function cleanCategoryName(value: unknown): string | undefined {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ").normalize("NFC") : "";
  return name.length >= 1 && name.length <= 50 ? name : undefined;
}

/** Subcategories: the category by `{ $category: name }` among the categories of the row's workspace. */
export function resolveSubcategories(rows: Row[], categories: Row[], stored: { id: string; name: string; workspaceId: string }[]) {
  const known = [...stored, ...categories.map((c) => ({ id: String(c.id), name: String(c.name), workspaceId: String(c.workspaceId) }))];
  return rows.map((row) => {
    const wanted = nameKey((row.categoryId as CategoryRef).$category);
    const found = known.filter((c) => c.workspaceId === row.workspaceId && nameKey(c.name) === wanted);
    if (found.length !== 1) throw new Error(`Fixtures: subcategory "${String(row.name)}": category "${(row.categoryId as CategoryRef).$category}" matches ${found.length} categories of its workspace, expected exactly one`);
    return { ...row, categoryId: found[0].id } as Row;
  });
}

/**
 * Resolves `{ $workspace: name }` to an id. A name shared by several workspaces is narrowed to those the
 * accounts of the set belong to (each account has its own "Personnel"); anything still ambiguous is refused.
 */
async function workspaceResolver(database: Database, setUserIds: string[]) {
  const all = await database.db
    .select({ id: workspace.id, name: workspace.name, userId: workspaceMember.userId })
    .from(workspace)
    .leftJoin(workspaceMember, eq(workspaceMember.workspaceId, workspace.id));
  const named = [...new Map(all.map((w) => [w.id, w])).values()];
  const mine = (id: string) => all.some((w) => w.id === id && w.userId !== null && setUserIds.includes(w.userId));
  return (ref: unknown): unknown => {
    if (!isWorkspaceRef(ref)) return ref;
    let found = named.filter((w) => w.name === ref.$workspace);
    if (found.length > 1 && setUserIds.length > 0) found = found.filter((w) => mine(w.id));
    if (found.length !== 1) throw new Error(`Fixtures: workspace "${ref.$workspace}" matches ${found.length} workspaces, expected exactly one`);
    return found[0].id;
  };
}

type Row = Record<string, unknown>;

async function resolveWorkspaces(database: Database, rows: Row[], setUserIds: string[], clean: (name: unknown) => unknown = cleanName) {
  const resolve = await workspaceResolver(database, setUserIds);
  // One INSERT would give every row the same creation date: the order of the list is the order of creation.
  const start = Date.now();
  return rows.map((row, i) => {
    const when = new Date(start + i);
    return { id: generateId(), createdAt: when, updatedAt: when, ...row, name: clean(row.name), workspaceId: resolve(row.workspaceId) } as Row;
  });
}

/**
 * Operations: the workspace by name or id, the account by `{ $account: name }` (among the accounts of that workspace,
 * in the set or already stored) or by id, the description trimmed. `accounts` are the resolved account rows of the set.
 */
async function resolveOperations(database: Database, rows: Row[], setUserIds: string[], accounts: Row[], categories: Row[] = [], subcategories: Row[] = [], payees: Row[] = []) {
  const resolve = await workspaceResolver(database, setUserIds);
  const stored = await database.db
    .select({ id: financialAccount.id, name: financialAccount.name, workspaceId: financialAccount.workspaceId })
    .from(financialAccount);
  const known = [...stored, ...accounts.map((a) => ({ id: String(a.id), name: String(a.name), workspaceId: String(a.workspaceId) }))];
  const storedCategories = await database.db.select({ id: category.id, name: category.name, workspaceId: category.workspaceId }).from(category);
  const knownCategories = [...storedCategories, ...categories.map((c) => ({ id: String(c.id), name: String(c.name), workspaceId: String(c.workspaceId) }))];
  const storedSubcategories = await database.db.select({ id: subcategory.id, name: subcategory.name, categoryId: subcategory.categoryId }).from(subcategory);
  const knownSubcategories = [...storedSubcategories, ...subcategories.map((s) => ({ id: String(s.id), name: String(s.name), categoryId: String(s.categoryId) }))];
  const storedPayees = await database.db.select({ id: payee.id, name: payee.name, workspaceId: payee.workspaceId }).from(payee);
  const knownPayees = [...storedPayees, ...payees.map((p) => ({ id: String(p.id), name: String(p.name), workspaceId: String(p.workspaceId) }))];
  const start = Date.now();
  return rows.map((row, i) => {
    const workspaceId = resolve(row.workspaceId) as string;
    let accountId = row.accountId;
    if (isAccountRef(accountId)) {
      const wanted = accountId.$account.trim().toLowerCase();
      const found = known.filter((a) => a.workspaceId === workspaceId && a.name.toLowerCase() === wanted);
      if (found.length !== 1) throw new Error(`Fixtures: operation #${i + 1}: account "${accountId.$account}" matches ${found.length} accounts of its workspace, expected exactly one`);
      accountId = found[0].id;
    } else if (!known.some((a) => a.id === accountId && a.workspaceId === workspaceId)) {
      throw new Error(`Fixtures: operation #${i + 1}: account "${String(accountId)}" is not an account of its workspace`);
    }
    const when = new Date(start + i);
    const picked: Row = {};
    if (isCategoryRef(row.categoryId)) {
      const wanted = nameKey(row.categoryId.$category);
      const found = knownCategories.filter((c) => c.workspaceId === workspaceId && nameKey(c.name) === wanted);
      if (found.length !== 1) throw new Error(`Fixtures: operation #${i + 1}: category "${row.categoryId.$category}" matches ${found.length} categories of its workspace, expected exactly one`);
      picked.categoryId = found[0].id;
      if (isSubcategoryRef(row.subcategoryId)) {
        const sub = row.subcategoryId.$subcategory;
        const inCategory = knownSubcategories.filter((s) => s.categoryId === found[0].id && nameKey(s.name) === nameKey(sub));
        if (inCategory.length !== 1) throw new Error(`Fixtures: operation #${i + 1}: subcategory "${sub}" is not a subcategory of category "${row.categoryId.$category}"`);
        picked.subcategoryId = inCategory[0].id;
      }
    } else if (row.categoryId !== undefined || row.subcategoryId !== undefined) {
      throw new Error(`Fixtures: operation #${i + 1}: categoryId must be { $category: name }, and subcategoryId { $subcategory: name } with it`);
    }
    if (isPayeeRef(row.payeeId)) {
      const wanted = nameKey(row.payeeId.$payee);
      const found = knownPayees.filter((p) => p.workspaceId === workspaceId && nameKey(p.name) === wanted);
      if (found.length !== 1) throw new Error(`Fixtures: operation #${i + 1}: payee "${row.payeeId.$payee}" matches ${found.length} payees of its workspace, expected exactly one`);
      picked.payeeId = found[0].id;
    } else if (row.payeeId !== undefined && row.payeeId !== null) {
      throw new Error(`Fixtures: operation #${i + 1}: payeeId must be { $payee: name }`);
    }
    const description = row.description === undefined || row.description === null ? null : String(row.description).trim();
    return { id: generateId(), createdAt: when, updatedAt: when, ...row, workspaceId, accountId, ...picked, description } as Row;
  });
}

/**
 * The workspace an account row points to must exist somewhere: in the set, in the database, or (by name) be the
 * Default workspace of an account of the set. Checked before the accounts are created, so a typo creates nothing.
 */
const DEFAULT_WORKSPACE_NAMES = [defaultWorkspaceName("fr"), defaultWorkspaceName("en")];

async function checkWorkspaceTargets(database: Database, set: FixtureSet, listedIds: Set<unknown>) {
  const rows = [
    ...(set.tables?.financial_account ?? []).map((row) => ({ label: `financial_account "${String(row.name)}"`, target: row.workspaceId })),
    ...(set.tables?.operation ?? []).map((row, i) => ({ label: `operation #${i + 1}`, target: row.workspaceId })),
    ...(set.tables?.category ?? []).map((row) => ({ label: `category "${String(row.name)}"`, target: row.workspaceId })),
    ...(set.tables?.subcategory ?? []).map((row) => ({ label: `subcategory "${String(row.name)}"`, target: row.workspaceId })),
    ...(set.tables?.payee ?? []).map((row) => ({ label: `payee "${String(row.name)}"`, target: row.workspaceId })),
  ];
  if (rows.length === 0) return;
  const stored = await database.db.select({ id: workspace.id, name: workspace.name }).from(workspace);
  const ids = new Set<unknown>([...listedIds, ...stored.map((w) => w.id)]);
  const names = new Set<string>([...stored.map((w) => w.name), ...(set.tables?.workspace ?? []).map((w) => String(w.name))]);
  if (set.accounts?.length) for (const name of DEFAULT_WORKSPACE_NAMES) names.add(name);
  for (const { label, target } of rows) {
    if (isWorkspaceRef(target)) {
      if (!names.has(target.$workspace)) throw new Error(`Fixtures: ${label}: no workspace named "${target.$workspace}"`);
    } else if (!ids.has(target)) {
      throw new Error(`Fixtures: ${label}: workspace "${String(target)}" is not a workspace of the set or of the database`);
    }
  }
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
  validateFinancialAccounts(set.tables?.financial_account ?? []);
  validateCategories(set.tables?.category ?? [], set.tables?.subcategory ?? []);
  validatePayees(set.tables?.payee ?? []);
  validateOperations(prepare(expected).find(([name]) => name === "operation")?.[1] ?? []);
  await checkWorkspaceTargets(database, set, listed);
  const setUserIds: string[] = [];
  for (const account of set.accounts ?? []) {
    const created = await createAccount(auth!, account);
    ids.set(created.email.toLowerCase(), created.id);
    setUserIds.push(created.id);
  }
  // Every row is resolved before the first insert, and the tables go in together: a failure leaves none of them.
  const prepared = prepare(ids);
  const accountRows = await resolveWorkspaces(database, prepared.find(([name]) => name === "financial_account")?.[1] ?? [], setUserIds);
  const rowsOf = (table: string) => prepared.find(([name]) => name === table)?.[1] ?? [];
  const categoryRows = await resolveWorkspaces(database, rowsOf("category"), setUserIds, cleanCategoryName);
  const storedCategories = await database.db.select({ id: category.id, name: category.name, workspaceId: category.workspaceId }).from(category);
  const subcategoryRows = resolveSubcategories(await resolveWorkspaces(database, rowsOf("subcategory"), setUserIds, cleanCategoryName), categoryRows, storedCategories);
  const payeeRows = await resolveWorkspaces(database, rowsOf("payee"), setUserIds, cleanPayeeName);
  const ready: (readonly [string, Row[]])[] = [];
  for (const [name, rows] of prepared) {
    if (name === "financial_account") ready.push([name, accountRows]);
    else if (name === "category") ready.push([name, categoryRows]);
    else if (name === "subcategory") ready.push([name, subcategoryRows]);
    else if (name === "payee") ready.push([name, payeeRows]);
    else if (name === "operation") ready.push([name, await resolveOperations(database, rows, setUserIds, accountRows, categoryRows, subcategoryRows, payeeRows)]);
    else ready.push([name, rows]);
  }
  const resolveWorkspace = await workspaceResolver(database, setUserIds);
  const transferRows = resolveDates(resolveUsers(set.transfers ?? [], ids), today) as Row[];
  const scheduleRows = resolveDates(set.schedules ?? [], today) as Row[];
  await database.db.transaction(async (tx) => {
    for (const [name, rows] of ready) {
      if (rows.length > 0) await tx.insert(FIXTURE_TABLES[name]).values(rows);
    }
    // The service runs in this transaction (a savepoint), so a refusal leaves nothing.
    const inTx = (workspaceId: string) => createScope({ ...database, db: tx } as unknown as Database, workspaceId);
    // The accounts exist now (the set's and the stored ones).
    const accounts = await tx.select({ id: financialAccount.id, name: financialAccount.name, workspaceId: financialAccount.workspaceId }).from(financialAccount);
    for (const [i, row] of transferRows.entries()) {
      const label = `transfer #${i + 1}`;
      const workspaceId = resolveWorkspace(row.workspaceId) as string;
      const account = (ref: unknown) => {
        if (!isAccountRef(ref)) throw new Error(`Fixtures: ${label}: accounts must be { $account: name }`);
        const wanted = ref.$account.trim().toLowerCase();
        const found = accounts.filter((a) => a.workspaceId === workspaceId && a.name.toLowerCase() === wanted);
        if (found.length !== 1) throw new Error(`Fixtures: ${label}: account "${ref.$account}" matches ${found.length} accounts of its workspace, expected exactly one`);
        return found[0].id;
      };
      const content = {
        sourceAccountId: account(row.sourceAccountId),
        targetAccountId: account(row.targetAccountId),
        amount: row.amount,
        date: row.date,
        description: row.description,
        cleared: row.cleared,
      };
      // A `repeat` ({ frequency, interval?, estimated? }) makes the transfer a Schedule of Transfers, its past Occurrences pointed.
      const out = row.repeat === undefined ? await createTransfer(inTx(workspaceId), content) : await createRepeatedTransfer(inTx(workspaceId), { ...content, repeat: row.repeat }, resolveRelativeDate({ $days: 0, $as: "date" }, today) as string);
      if (!out.ok) throw new Error(`Fixtures: ${label}: refused by the transfer service (${out.error})`);
      if (row.repeat !== undefined && out.value.scheduleId) {
        await inTx(workspaceId).schedules.settleThrough(out.value.scheduleId, resolveRelativeDate({ $days: -3, $as: "date" }, today) as string);
      }
    }
    await loadBudgets(tx, inTx, set.budgets ?? [], resolveWorkspace, accounts, resolveRelativeDate({ $days: 0, $as: "date" }, today) as string);
    if (scheduleRows.length === 0) return;
    const todayDay = resolveRelativeDate({ $days: 0, $as: "date" }, today) as string;
    const pointedUntil = resolveRelativeDate({ $days: -3, $as: "date" }, today) as string;
    const categories = await tx.select({ id: category.id, name: category.name, workspaceId: category.workspaceId }).from(category);
    const subcategories = await tx.select({ id: subcategory.id, name: subcategory.name, categoryId: subcategory.categoryId }).from(subcategory);
    const payees = await tx.select({ id: payee.id, name: payee.name, workspaceId: payee.workspaceId }).from(payee);
    for (const [i, row] of scheduleRows.entries()) {
      const label = `schedule #${i + 1}`;
      const workspaceId = resolveWorkspace(row.workspaceId) as string;
      const one = <T>(found: T[], what: string): T => {
        if (found.length !== 1) throw new Error(`Fixtures: ${label}: ${what} matches ${found.length} of its workspace, expected exactly one`);
        return found[0];
      };
      if (!isAccountRef(row.accountId)) throw new Error(`Fixtures: ${label}: accountId must be { $account: name }`);
      const wantedAccount = row.accountId.$account.trim().toLowerCase();
      const accountId = one(accounts.filter((a) => a.workspaceId === workspaceId && a.name.toLowerCase() === wantedAccount), `account "${row.accountId.$account}"`).id;
      const named = <T extends { name: string; workspaceId: string }>(list: T[], name: string) => list.filter((x) => x.workspaceId === workspaceId && nameKey(x.name) === nameKey(name));
      const picked: Row = {};
      if (isPayeeRef(row.payeeId)) picked.payeeId = one(named(payees, row.payeeId.$payee), `payee "${row.payeeId.$payee}"`).id;
      if (isCategoryRef(row.categoryId)) {
        const found = one(named(categories, row.categoryId.$category), `category "${row.categoryId.$category}"`);
        picked.categoryId = found.id;
        if (isSubcategoryRef(row.subcategoryId)) {
          const sub = row.subcategoryId.$subcategory;
          picked.subcategoryId = one(subcategories.filter((s) => s.categoryId === found.id && nameKey(s.name) === nameKey(sub)), `subcategory "${sub}"`).id;
        }
      }
      const { workspaceId: _w, accountId: _a, payeeId: _p, categoryId: _c, subcategoryId: _s, ...rest } = row;
      const out = await createSchedule(inTx(workspaceId), { ...rest, accountId, ...picked }, todayDay);
      if (!out.ok) throw new Error(`Fixtures: ${label}: refused by the schedule service (${out.error})`);
      // Past Occurrences are pointed: an estimated one is confirmed by it (pointing and estimated never go together).
      await inTx(workspaceId).schedules.settleThrough(out.value.schedule.id, pointedUntil);
    }
  });
}

/** "YYYY-MM" of the month `offset` months from the one of `day` ("YYYY-MM-DD"). */
function monthFrom(day: string, offset: number): string {
  const index = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + offset;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Inserts the `budgets` of a set (see {@link FixtureSet}); a reference that matches nothing fails the whole load. */
async function loadBudgets(
  tx: Pick<Database["db"], "select">,
  inTx: (workspaceId: string) => ReturnType<typeof createScope>,
  rows: Row[],
  resolveWorkspace: (ref: unknown) => unknown,
  accounts: { id: string; name: string; workspaceId: string }[],
  todayDay: string,
) {
  if (rows.length === 0) return;
  const categories = await tx.select({ id: category.id, name: category.name, workspaceId: category.workspaceId }).from(category);
  const subcategories = await tx.select({ id: subcategory.id, name: subcategory.name, categoryId: subcategory.categoryId }).from(subcategory);
  for (const [i, row] of rows.entries()) {
    const label = `budget #${i + 1}`;
    const workspaceId = resolveWorkspace(row.workspaceId) as string;
    const found = categories.filter((c) => c.workspaceId === workspaceId && nameKey(c.name) === nameKey(String(row.category)));
    if (found.length !== 1) throw new Error(`Fixtures: ${label}: category "${row.category}" matches ${found.length} of its workspace, expected exactly one`);
    let subcategoryId: string | null = null;
    if (row.subcategory !== undefined) {
      const subs = subcategories.filter((s) => s.categoryId === found[0].id && nameKey(s.name) === nameKey(String(row.subcategory)));
      if (subs.length !== 1) throw new Error(`Fixtures: ${label}: subcategory "${row.subcategory}" matches ${subs.length}, expected exactly one`);
      subcategoryId = subs[0].id;
    }
    const revisions = (row.revisions ?? []) as { month: number; amount: number; active?: boolean; projected?: boolean; account?: string }[];
    if (revisions.length === 0) throw new Error(`Fixtures: ${label}: needs at least one revision`);
    const fields = revisions.map((r) => {
      let accountId: string | null = null;
      if (r.projected) {
        const wanted = accounts.filter((a) => a.workspaceId === workspaceId && nameKey(a.name) === nameKey(String(r.account)));
        if (wanted.length !== 1) throw new Error(`Fixtures: ${label}: account "${r.account}" matches ${wanted.length} of its workspace, expected exactly one`);
        accountId = wanted[0].id;
      }
      return { month: monthFrom(todayDay, r.month), amount: r.amount, active: r.active ?? true, projected: r.projected ?? false, accountId };
    });
    const { month: startMonth, ...first } = fields[0];
    const queries = inTx(workspaceId).budgets;
    const made = await queries.insert({
      categoryId: subcategoryId === null ? found[0].id : null,
      subcategoryId,
      currency: String(row.currency),
      period: row.period as "month" | "year",
      startMonth,
      first,
    });
    if (made === "exists") throw new Error(`Fixtures: ${label}: a Budget already exists for this category and currency`);
    for (const { month, ...rest } of fields.slice(1)) await queries.upsertRevision(made.id, month, rest);
  }
}
