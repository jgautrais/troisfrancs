import { sql } from "drizzle-orm";
import type { Database } from "../db";

/**
 * Data generator of the performance test (`operations.perf.test.ts`). Not a fixture: it is never listed in
 * `FIXTURE_TABLES` nor used by the development or sample data, and it writes straight into the tables, in bulk,
 * with `INSERT ... SELECT generate_series` (300,000 rows in seconds, no row-by-row code).
 * Deterministic: every value comes from a hash of the account, the row number and `SEED`.
 */

/** Reference volume: 300,000 operations in the workspace, at most 50,000 in one account. */
export const REFERENCE_ACCOUNT_SIZES = [50_000, 50_000, 50_000, 50_000, 50_000, 30_000, 20_000];
/** Fixed "today" of the generated data and of the measures: dates run from about 5.5 years before to 2.7 after. */
export const PERF_TODAY = "2026-06-15";
const SEED = 20260615;
const DAYS_BEFORE = 2000;
const DAYS_SPREAD = 3000;
const CATEGORIES = 8;
const SUBCATEGORIES = 3;
/** Payees of the workspace; a third of the operations have none, and 30% of those with one have no description. */
export const PAYEES = 300;
const NO_PAYEE_PERCENT = 33;
const NO_DESCRIPTION_PERCENT = 30;
/** One transfer for this many operations of the smaller of the first two accounts. */
const TRANSFER_DIVISOR = 20;

/** Free-text labels, with accents and mixed case; a number is appended to each one. */
const LABELS = [
  "Café du coin",
  "Boulangerie Éclair",
  "Épicerie fine",
  "Supermarché Été",
  "Loyer août",
  "Salaire",
  "Remboursement mutuelle",
  "Cinéma Gaumont",
  "Crèche Les Lutins",
  "Essence Total",
  "Pharmacie de l’Hôtel-de-Ville",
  "Électricité",
  "Abonnement téléphone",
  "Restaurant Chez Léon",
  "Virement épargne",
  "Marché de Noël",
  "Décathlon",
  "Médecin généraliste",
  "Librairie Mollat",
  "Garage Sévigné",
];

export interface GenerateOptions {
  workspaceId: string;
  /** Operations per account (one account each). */
  accountSizes?: number[];
}

export interface GeneratedAccount {
  id: string;
  name: string;
  operations: number;
}

/** Creates the workspace and its accounts and operations. The caller removes it (`delete from workspace`, cascading). */
export async function generateOperations(db: Database["db"], options: GenerateOptions): Promise<{ accounts: GeneratedAccount[] }> {
  const { workspaceId, accountSizes = REFERENCE_ACCOUNT_SIZES } = options;
  await db.execute(sql`insert into workspace (id, name, color) values (${workspaceId}, 'Performance', 'blue')`);
  const labels = sql`array[${sql.join(
    LABELS.map((l) => sql`${l}`),
    sql`, `,
  )}]::text[]`;
  // 8 categories of 3 subcategories each; about 20% of the operations have none, half of the others a subcategory.
  for (let c = 1; c <= CATEGORIES; c++) {
    await db.execute(sql`insert into category (id, workspace_id, name, swatch) values (${`${workspaceId}_c${c}`}, ${workspaceId}, ${`Category ${c}`}, 'blue')`);
    for (let u = 1; u <= SUBCATEGORIES; u++) {
      await db.execute(sql`
        insert into subcategory (id, workspace_id, category_id, name)
        values (${`${workspaceId}_c${c}_s${u}`}, ${workspaceId}, ${`${workspaceId}_c${c}`}, ${`Subcategory ${u}`})`);
    }
  }
  // Names are a label and a number, so "café" and "mollat" match payees as well as descriptions.
  await db.execute(sql`
    insert into payee (id, workspace_id, name)
    select ${workspaceId} || '_p' || g, ${workspaceId}, (${labels})[1 + g % ${LABELS.length}] || ' ' || (g / ${LABELS.length})
    from generate_series(1, ${PAYEES}) as g`);
  const accounts: GeneratedAccount[] = [];
  for (const [index, size] of accountSizes.entries()) {
    const id = `${workspaceId}_a${index + 1}`;
    const name = `Account ${String(index + 1).padStart(2, "0")}`;
    await db.execute(sql`
      insert into financial_account (id, workspace_id, name, color, currency, opening_balance)
      values (${id}, ${workspaceId}, ${name}, 'blue', 'EUR', ${100_000 * (index + 1)})`);
    await db.execute(sql`
      with rows as (
        select g,
          hashtextextended(${index + 1} || ':' || g, ${SEED}) & 2147483647 as h1,
          hashtextextended(${index + 1} || ':' || g, ${SEED + 1}) & 2147483647 as h2,
          hashtextextended(${index + 1} || ':' || g, ${SEED + 2}) & 2147483647 as h3,
          hashtextextended(${index + 1} || ':' || g, ${SEED + 3}) & 2147483647 as h4,
          hashtextextended(${index + 1} || ':' || g, ${SEED + 4}) & 2147483647 as h5,
          hashtextextended(${index + 1} || ':' || g, ${SEED + 5}) & 2147483647 as h6,
          hashtextextended(${index + 1} || ':' || g, ${SEED + 6}) & 2147483647 as h7,
          hashtextextended(${index + 1} || ':' || g, ${SEED + 7}) & 2147483647 as h8,
          hashtextextended(${index + 1} || ':' || g, ${SEED + 8}) & 2147483647 as h9
        from generate_series(1, ${size}) as g
      ), dated as (
        select *, (${PERF_TODAY}::date - ${DAYS_BEFORE}::int + (h3 % ${DAYS_SPREAD})::int) as day from rows
      )
      insert into operation (id, workspace_id, account_id, amount, date, description, cleared, estimated, created_at, updated_at, category_id, subcategory_id, payee_id)
      select
        ${id} || '_' || lpad(g::text, 7, '0'),
        ${workspaceId}, ${id},
        (case when h1 % 100 < 70 then -1 else 1 end) * (1 + h2 % 250000)::bigint,
        day,
        case when h8 % 100 >= ${NO_PAYEE_PERCENT} and h9 % 100 < ${NO_DESCRIPTION_PERCENT} then null
          else (${labels})[1 + h5 % ${LABELS.length}] || ' ' || (h5 / ${LABELS.length}) % 1000 end,
        case
          when day <= ${PERF_TODAY}::date - 14::int then h4 % 100 < 95
          when day <= ${PERF_TODAY}::date then h4 % 100 < 30
          else h4 % 100 < 2
        end,
        -- A few uncleared operations of the last two weeks and the future are estimated (never a cleared one).
        day > ${PERF_TODAY}::date - 14::int and h4 % 100 >= 30 and h9 % 100 < 4,
        timestamp '2020-01-01' + g * interval '1 second',
        timestamp '2020-01-01' + g * interval '1 second',
        case when h6 % 10 < ${CATEGORIES} then ${workspaceId} || '_c' || (1 + h6 % 10) end,
        case when h6 % 10 < ${CATEGORIES} and h7 % 2 = 0 then ${workspaceId} || '_c' || (1 + h6 % 10) || '_s' || (1 + (h7 / 2) % ${SUBCATEGORIES}) end,
        case when h8 % 100 >= ${NO_PAYEE_PERCENT} then ${workspaceId} || '_p' || (1 + (h8 / 100) % ${PAYEES}) end
      from dated`);
    accounts.push({ id, name, operations: size });
  }
  // Transfers: the first operations of the first two accounts, paired by row number (5% of the smaller account), become
  // the two sides of a transfer of the same date, absolute amount, description, cleared and estimated flags, with no category or payee.
  const [first, second] = accounts;
  const pairs = first && second ? Math.floor(Math.min(first.operations, second.operations) / TRANSFER_DIVISOR) : 0;
  if (pairs > 0) {
    await db.execute(sql`insert into transfer (id, workspace_id) select ${workspaceId} || '_t' || g, ${workspaceId} from generate_series(1, ${pairs}) as g`);
    for (const [account, sign] of [[first, -1], [second, 1]] as const) {
      await db.execute(sql`
        with source as (
          select g, o.date, abs(o.amount) as amount, o.cleared, o.estimated, coalesce(o.description, 'Virement épargne ' || g) as description
          from generate_series(1, ${pairs}) as g
          join operation o on o.id = ${first.id} || '_' || lpad(g::text, 7, '0')
        )
        update operation t
        set transfer_id = ${workspaceId} || '_t' || source.g, amount = ${sign} * source.amount, date = source.date,
          description = source.description, cleared = source.cleared, estimated = source.estimated, category_id = null, subcategory_id = null, payee_id = null
        from source
        where t.id = ${account.id} || '_' || lpad(source.g::text, 7, '0')`);
    }
  }
  // What autovacuum does soon after a bulk load: fresh statistics, and the visibility map that index-only scans need.
  await db.execute(sql`vacuum analyze operation`);
  return { accounts };
}
