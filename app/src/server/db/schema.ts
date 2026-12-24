import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";

/** Key/value settings of the instance. */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

// Account tables follow the shape the authentication library expects.

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  /** "admin" for the account created on first use, "user" otherwise. No special right yet. */
  role: text("role").notNull().default("user"),
  /** Interface language chosen by the user ("fr" or "en"); null until chosen. */
  locale: text("locale"),
  /** Only the Preferences the user changed; `server/preferences.ts` applies the defaults when reading. */
  preferences: jsonb("preferences").$type<Record<string, unknown>>().notNull().default({}),
  /** Workspace last used, to open it first; null until one is used, or once it is gone. */
  lastWorkspaceId: text("last_workspace_id").references((): AnyPgColumn => workspace.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  /** Last gesture of the User in this session, signalled by the page; sign-in is the first one. */
  lastActivityAt: timestamp("last_activity_at").notNull().defaultNow(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Login attempt counters, one row per client IP and path. */
export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/** A workspace: an isolated container for finances, with a name and a swatch (see `swatches.ts`). */
export const workspace = pgTable("workspace", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Swatch key, never a colour value. */
  color: text("color").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const workspaceMember = pgTable(
  "workspace_member",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** "owner" is the only role for now. */
    role: text("role").notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.userId] })],
);

/**
 * A financial account (bank account, cash...) of a workspace. Not to be mixed with the `account` table
 * of the authentication library, which holds sign-in methods: hence the name. The balance is never stored.
 */
export const financialAccount = pgTable(
  "financial_account",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Swatch key, never a colour value. */
    color: text("color").notNull(),
    /** ISO 4217 code. */
    currency: text("currency").notNull(),
    /** Integer in minor units of `currency`, negative allowed, at most 10^12 in absolute value. */
    openingBalance: bigint("opening_balance", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("financial_account_workspace_name_unique").on(table.workspaceId, sql`lower(${table.name})`),
    check("financial_account_opening_balance_range", sql`${table.openingBalance} between -1000000000000 and 1000000000000`),
  ],
);

/**
 * A category of a workspace (Food, Health...), with a swatch. Names are unique per workspace regardless of case and
 * accents. Reads and writes go through `workspaces/scoped.ts` only.
 */
export const category = pgTable(
  "category",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Swatch key, never a colour value (checked by the service, as for `workspace.color`). */
    swatch: text("swatch").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("category_workspace_name_unique").on(table.workspaceId, sql`lower(unaccent_immutable(${table.name}))`),
    check("category_name_length", sql`char_length(${table.name}) between 1 and 50`),
  ],
);

/** A subcategory: belongs to one category, has no colour of its own. Unique name per category, as for categories. */
export const subcategory = pgTable(
  "subcategory",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => category.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("subcategory_category_name_unique").on(table.categoryId, sql`lower(unaccent_immutable(${table.name}))`),
    // Target of the composite foreign key of `operation`: a subcategory is only valid with its own category.
    unique("subcategory_category_id_id_unique").on(table.categoryId, table.id),
    check("subcategory_name_length", sql`char_length(${table.name}) between 1 and 50`),
  ],
);

/**
 * A payee of a workspace (a shop, an employer...): a name and an optional default category. Names are unique per workspace
 * regardless of case and accents. Reads and writes go through `workspaces/scoped.ts` only. Deleting a payee copies its name
 * into the description of its operations that have none: a `BEFORE DELETE` trigger of the migration (invisible to drizzle-kit).
 *
 * The foreign keys of the default category are written by hand in the migration as NO ACTION DEFERRABLE INITIALLY
 * DEFERRED, cleared by BEFORE DELETE triggers of the category and the subcategory, as those of `schedule` (see there).
 */
export const payee = pgTable(
  "payee",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** What the form fills in when the payee is chosen; the operations themselves are never changed by it. */
    defaultCategoryId: text("default_category_id").references(() => category.id, { onDelete: "set null" }),
    defaultSubcategoryId: text("default_subcategory_id"),
    /** False once someone asked not to be offered a default category for this payee. */
    defaultCategoryOffer: boolean("default_category_offer").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("payee_workspace_name_unique").on(table.workspaceId, sql`lower(unaccent_immutable(${table.name}))`),
    check("payee_name_length", sql`char_length(${table.name}) between 1 and 100`),
    check("payee_default_subcategory_needs_category", sql`${table.defaultSubcategoryId} is null or ${table.defaultCategoryId} is not null`),
    // Hand-edited in the migration (deferred, cleared by triggers): see the comment of the table.
    foreignKey({
      name: "payee_default_category_subcategory_fk",
      columns: [table.defaultCategoryId, table.defaultSubcategoryId],
      foreignColumns: [subcategory.categoryId, subcategory.id],
    }).onDelete("set null"),
    index("payee_default_category").on(table.defaultCategoryId),
    index("payee_default_subcategory").on(table.defaultSubcategoryId),
  ],
);

/**
 * A Schedule: the rule of recurring operations. Its Occurrences are real `operation` rows, created ahead of
 * time by the refill (`workspaces/schedules.ts`). Reads and writes go through `workspaces/scoped.ts` only.
 *
 * The foreign keys to payee, category and subcategory (and `operation.schedule_id`) are written by hand in the migration
 * as NO ACTION DEFERRABLE INITIALLY DEFERRED, cleared by BEFORE DELETE triggers of the parents (0021): drizzle-kit
 * cannot express either, and an ON DELETE SET NULL breaks the deletion of a workspace (see the migration).
 */
export const schedule = pgTable(
  "schedule",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** Deleting the account deletes its Schedules. */
    accountId: text("account_id")
      .notNull()
      .references(() => financialAccount.id, { onDelete: "cascade" }),
    /**
     * A Schedule of Transfers: the account the money reaches (`accountId` is the source). Each Occurrence is then a whole
     * Transfer, and `amount` is absolute. Deleting either account deletes the Schedule. Null for a Schedule of operations.
     */
    targetAccountId: text("target_account_id").references(() => financialAccount.id, { onDelete: "cascade" }),
    /** What each Occurrence receives: signed integer in minor units, as `operation.amount` (absolute for a Transfer). */
    amount: bigint("amount", { mode: "number" }).notNull(),
    description: text("description"),
    payeeId: text("payee_id").references(() => payee.id, { onDelete: "set null" }),
    categoryId: text("category_id").references(() => category.id, { onDelete: "set null" }),
    subcategoryId: text("subcategory_id"),
    /** Default of the Occurrences, independent of the flag of each operation. */
    estimated: boolean("estimated").notNull().default(false),
    /** First slot, and anchor of the day of the month ("YYYY-MM-DD"). */
    startDate: date("start_date", { mode: "string" }).notNull(),
    /**
     * Day of the month the slots aim at. It is the day of `startDate`, except for a Schedule created by a split on a
     * slot that fell short (31 brought back to 28): the new Schedule starts on the 28th and keeps aiming at the 31st.
     */
    anchorDay: integer("anchor_day").notNull(),
    /** "day", "week", "month" or "year". */
    frequency: text("frequency").notNull(),
    /** "Every N frequency": at least 1. */
    interval: integer("interval").notNull().default(1),
    /** Last day a slot may fall on, included; null: no end. "After N occurrences" is stored as this date. */
    endDate: date("end_date", { mode: "string" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("schedule_amount_range", sql`${table.amount} <> 0 and abs(${table.amount}) <= 1000000000000`),
    check("schedule_description_length", sql`char_length(${table.description}) between 1 and 200`),
    check("schedule_description_or_payee", sql`${table.description} is not null or ${table.payeeId} is not null or ${table.targetAccountId} is not null`),
    check(
      "schedule_transfer_plain",
      sql`${table.targetAccountId} is null or (${table.targetAccountId} <> ${table.accountId} and ${table.amount} > 0 and ${table.categoryId} is null and ${table.payeeId} is null)`,
    ),
    index("schedule_target_account").on(table.targetAccountId),
    check("schedule_frequency", sql`${table.frequency} in ('day', 'week', 'month', 'year')`),
    check("schedule_interval", sql`${table.interval} between 1 and 1000`),
    check("schedule_anchor_day", sql`${table.anchorDay} between 1 and 31`),
    check("schedule_end_after_start", sql`${table.endDate} is null or ${table.endDate} >= ${table.startDate}`),
    check("schedule_subcategory_needs_category", sql`${table.subcategoryId} is null or ${table.categoryId} is not null`),
    // Hand-edited in the migration (deferred, cleared by triggers): see the comment of the table.
    foreignKey({
      name: "schedule_category_subcategory_fk",
      columns: [table.categoryId, table.subcategoryId],
      foreignColumns: [subcategory.categoryId, subcategory.id],
    }).onDelete("set null"),
    index("schedule_workspace").on(table.workspaceId, table.startDate),
    index("schedule_account").on(table.accountId),
    index("schedule_payee").on(table.payeeId),
    index("schedule_category").on(table.categoryId),
    index("schedule_subcategory").on(table.subcategoryId),
  ],
);

/**
 * A slot of a Schedule whose Occurrence the user deleted: the refill leaves it alone. It goes with the Schedule.
 */
export const scheduleSkippedSlot = pgTable(
  "schedule_skipped_slot",
  {
    scheduleId: text("schedule_id")
      .notNull()
      .references(() => schedule.id, { onDelete: "cascade" }),
    slot: date("slot", { mode: "string" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.scheduleId, table.slot] })],
);

/**
 * A bank operation on a financial account. The currency is the account's.
 * Reads and writes go through `workspaces/scoped.ts` only.
 */
/**
 * A transfer between two accounts of one currency: two operations of the workspace (source negative, target positive)
 * that point here through `operation.transfer_id`. The row holds nothing else: the common fields live on the two
 * operations and are written together by `workspaces/transfers.ts`, the only code allowed to do so.
 */
export const transfer = pgTable("transfer", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" }),
});

export const operation = pgTable(
  "operation",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    accountId: text("account_id")
      .notNull()
      .references(() => financialAccount.id, { onDelete: "cascade" }),
    /** Signed integer in minor units (negative: money out), never 0, at most 10^12 in absolute value. */
    amount: bigint("amount", { mode: "number" }).notNull(),
    /** Calendar day "YYYY-MM-DD", no time of day and no time zone: read and written as a string. */
    date: date("date", { mode: "string" }).notNull(),
    /** Optional when the operation has a payee (`operation_description_or_payee`). */
    description: text("description"),
    /**
     * The description folded (lower case, no accents) for the search, kept by the database. The trigram index sits on
     * it, and the search compares with a plain LIKE: re-running `unaccent` on every row the index returns cost more than
     * reading them (12,000 rows of a 300,000-operation workspace).
     */
    descriptionSearch: text("description_search").generatedAlwaysAs(sql`lower(unaccent_immutable(description))`),
    cleared: boolean("cleared").notNull().default(false),
    /** The amount is approximate until the bank confirms it; clearing the operation confirms it (the flag is dropped). */
    estimated: boolean("estimated").notNull().default(false),
    /** Set on the two sides of a transfer, null for an ordinary operation. Never depends on the order of a cascade: SET NULL. */
    transferId: text("transfer_id").references(() => transfer.id, { onDelete: "set null" }),
    categoryId: text("category_id").references(() => category.id, { onDelete: "set null" }),
    subcategoryId: text("subcategory_id"),
    payeeId: text("payee_id").references(() => payee.id, { onDelete: "set null" }),
    /** The Schedule this operation is an Occurrence of, or null. The Schedule's deletion detaches its Occurrences. */
    scheduleId: text("schedule_id").references(() => schedule.id, { onDelete: "set null" }),
    /** Scheduled date of an Occurrence (its slot), distinct from `date`, which the user may move. Never changes. */
    slot: date("slot", { mode: "string" }),
    /** An Occurrence changed on its own: attached to its Schedule, it no longer follows the Schedule's changes. */
    exception: boolean("exception").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("operation_amount_range", sql`${table.amount} <> 0 and abs(${table.amount}) <= 1000000000000`),
    check("operation_description_length", sql`char_length(${table.description}) between 1 and 200`),
    // Stable order of the table and running balances of an account. `amount` rides along so the sum of a range of
    // the order is answered by the index alone.
    index("operation_account_order").on(table.accountId, table.date, table.createdAt, table.id, table.amount),
    // Sorts by amount and by description (same tie-breakers, read forwards or backwards).
    index("operation_account_amount").on(table.accountId, table.amount, table.createdAt, table.id),
    // The same sort over the whole workspace (page Operations, no account filter).
    index("operation_workspace_amount").on(table.workspaceId, table.amount, table.createdAt, table.id),
    index("operation_account_description").on(table.accountId, table.description, table.createdAt, table.id),
    // The list puts the operations without description last in both directions: the descending list needs its own
    // index (the one above, read backwards, would put them first).
    index("operation_account_description_desc").on(
      table.accountId,
      table.description.desc().nullsLast(),
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    // Search in the description: trigrams of the folded text (see `description_search` above).
    index("operation_description_trgm").using("gin", sql`${table.descriptionSearch} gin_trgm_ops`),
    // Dashboard sections (to clear, recently cleared) and workspace balances.
    // The summary (months by category over a period): every column it reads sits in the index, and the index leaves
    // the transfer sides out (the summary reads the other operations only), so a year is one index-only scan.
    index("operation_workspace_summary").on(table.workspaceId, table.date, table.accountId, table.categoryId, table.subcategoryId, table.amount).where(sql`${table.transferId} is null`),
    // The "Estimated" filter of the lists: few rows are estimated, so the partial indexes stay small.
    index("operation_workspace_estimated").on(table.workspaceId, table.date.desc()).where(sql`${table.estimated}`),
    index("operation_account_estimated").on(table.accountId, table.date.desc()).where(sql`${table.estimated}`),
    index("operation_workspace_cleared_date").on(table.workspaceId, table.cleared, table.date),
    // The total of an account list filtered on cleared (yes or no): `count(*) where account_id = ? and cleared = ?` is one
    // index-only scan of the account's matching entries. Without it the planner reads the whole table (the
    // workspace index above holds every account).
    index("operation_account_cleared").on(table.accountId, table.cleared),
    // The page of the unfiltered workspace list (`order by date desc, created_at desc, id desc`, so nulls first):
    // the index gives the first rows of the order, the table is not sorted.
    index("operation_workspace_order").on(
      table.workspaceId,
      table.date.desc().nullsFirst(),
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    // A subcategory belongs to the category of the operation. MATCH SIMPLE skips a null column, so the check below
    // forbids a subcategory without category. Deleting a subcategory only clears `subcategory_id`: the migration
    // writes `ON DELETE SET NULL ("subcategory_id")` (PostgreSQL 15+), which drizzle-kit cannot express. Deleting a
    // category clears both columns through a BEFORE DELETE trigger of the migration (also invisible to drizzle-kit).
    foreignKey({
      name: "operation_category_subcategory_fk",
      columns: [table.categoryId, table.subcategoryId],
      foreignColumns: [subcategory.categoryId, subcategory.id],
    }).onDelete("set null"),
    check("operation_subcategory_needs_category", sql`${table.subcategoryId} is null or ${table.categoryId} is not null`),
    index("operation_category").on(table.categoryId),
    index("operation_subcategory").on(table.subcategoryId),
    // Filter of the list by category inside an account, in the stable order.
    index("operation_account_category_order").on(table.accountId, table.categoryId, table.date, table.createdAt, table.id),
    // The same across the whole workspace (no account chosen): the page is an ordered index-only scan, the count too.
    index("operation_workspace_category_order").on(table.workspaceId, table.categoryId, table.date, table.createdAt, table.id),
    // A transfer may have neither (its description is optional); it never has a category or a payee.
    // A slot exists once per Schedule: the refill is idempotent and a moved or deleted Occurrence is not created again.
    // Partial: an ordinary operation (the other 99.9 %) adds no entry to this index.
    // A Transfer holds its slot on both sides: only its source side (negative) is counted.
    // The Occurrences of a Schedule (the unique index below leaves the target sides out, so a lookup by Schedule cannot use it).
    index("operation_schedule").on(table.scheduleId, table.slot).where(sql`${table.scheduleId} is not null`),
    uniqueIndex("operation_schedule_slot").on(table.scheduleId, table.slot).where(sql`${table.scheduleId} is not null and (${table.transferId} is null or ${table.amount} < 0)`),
    check("operation_description_or_payee", sql`${table.description} is not null or ${table.payeeId} is not null or ${table.transferId} is not null`),
    check("operation_transfer_plain", sql`${table.transferId} is null or (${table.categoryId} is null and ${table.payeeId} is null)`),
    // The two sides of a transfer, and the transfers of an account (index-only count for the deletion dialog).
    index("operation_transfer").on(table.transferId, table.accountId).where(sql`${table.transferId} is not null`),
    // Counts per payee and the `SET NULL` of a payee deletion.
    index("operation_payee").on(table.payeeId),
    // Filter of the list by payee inside an account / across the workspace, in the stable order.
    index("operation_account_payee_order").on(table.accountId, table.payeeId, table.date, table.createdAt, table.id),
    index("operation_workspace_payee_order").on(table.workspaceId, table.payeeId, table.date, table.createdAt, table.id),
    // "No payee" (a third of the operations): partial, so the stable order is read straight from a smaller index and
    // the count does not scan the other two thirds' entries.
    index("operation_account_no_payee_order").on(table.accountId, table.date, table.createdAt, table.id).where(sql`${table.payeeId} is null`),
    index("operation_workspace_no_payee_order").on(table.workspaceId, table.date, table.createdAt, table.id).where(sql`${table.payeeId} is null`),
  ],
);

/**
 * A Budget: a limit on spending (never on income) of one category or one subcategory, in one currency, per month or per
 * calendar year. Category or subcategory (exactly one), currency, period and start month are set at creation and never
 * change. At most one Budget per category and currency, and per subcategory and currency. Deleting the category or the
 * subcategory deletes its Budgets. What is consumed and what remains is computed, never stored. The amount, whether the
 * Budget is active and whether it is projected live in `budget_revision`. Reads and writes go through
 * `workspaces/scoped.ts` only.
 */
export const budget = pgTable(
  "budget",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    categoryId: text("category_id").references(() => category.id, { onDelete: "cascade" }),
    subcategoryId: text("subcategory_id").references(() => subcategory.id, { onDelete: "cascade" }),
    /** ISO 4217 code. */
    currency: text("currency").notNull(),
    /** "month" or "year" (calendar year). */
    period: text("period").notNull(),
    /** First month of the Budget, "YYYY-MM": before it the Budget does not exist. Also the month of its first revision. */
    startMonth: text("start_month").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("budget_category_xor_subcategory", sql`(${table.categoryId} is null) <> (${table.subcategoryId} is null)`),
    check("budget_period", sql`${table.period} in ('month', 'year')`),
    check("budget_start_month", sql`${table.startMonth} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    uniqueIndex("budget_category_currency_unique").on(table.categoryId, table.currency).where(sql`${table.categoryId} is not null`),
    uniqueIndex("budget_subcategory_currency_unique").on(table.subcategoryId, table.currency).where(sql`${table.subcategoryId} is not null`),
    index("budget_workspace").on(table.workspaceId, table.startMonth),
  ],
);

/**
 * A change of a Budget from a month on ("YYYY-MM", the month of effect, never a past month when written): the revision
 * in force for a month is the latest one at or before it. One revision per Budget and month: a second write for the
 * same month corrects it. Deleting the carrying account clears `account_id` (the service also records a revision that is
 * no longer projected from the current month on); a projected revision without an account counts as not projected.
 */
export const budgetRevision = pgTable(
  "budget_revision",
  {
    budgetId: text("budget_id")
      .notNull()
      .references(() => budget.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    /** Integer in minor units of the Budget currency, above 0, at most 10^12. */
    amount: bigint("amount", { mode: "number" }).notNull(),
    active: boolean("active").notNull().default(true),
    /** "Include in projected balance": the remainder counts in the projected balance of `accountId`. */
    projected: boolean("projected").notNull().default(false),
    /** The account carrying the projection, of the Budget currency; null when not projected. */
    accountId: text("account_id").references(() => financialAccount.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.budgetId, table.month] }),
    check("budget_revision_month", sql`${table.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("budget_revision_amount_range", sql`${table.amount} > 0 and ${table.amount} <= 1000000000000`),
    check("budget_revision_account_needs_projected", sql`${table.accountId} is null or ${table.projected}`),
    index("budget_revision_account").on(table.accountId).where(sql`${table.accountId} is not null`),
  ],
);
