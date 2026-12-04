import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { sql } from "drizzle-orm";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { createTestDatabase, serverUrl } from "../test-db";
import { listAccountsWithBalances } from "../workspaces/financial-accounts";
import { createScope, NO_CATEGORY, type OperationListQuery } from "../workspaces/scoped";
import { generateOperations, PERF_TODAY } from "./generate-operations";
import { formatTable, median, type Measure } from "./measure";

/**
 * Performance guard of the Operations milestone. Run by `sh scripts/perf.sh`, never by the usual suite
 * (`PERF` is unset there and the test is skipped). 300,000 operations, 50,000 in the largest account.
 */

/** Budget of every key query, in milliseconds, on the median of `TRIALS` runs. The only place it is written. */
export const BUDGET_MS = 100;
const WARMUP = 2;
const TRIALS = 9;
const PAGE_SIZE = 50;
/** Page 900 of the 50,000-operation account, 1,000 pages long. */
const DEEP_PAGE = 900;

const day = (offset: number) => new Date(Date.parse(`${PERF_TODAY}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

const base = (accountId: string | undefined): OperationListQuery => ({
  accountId,
  sort: "date",
  dir: "desc",
  page: 1,
  pageSize: PAGE_SIZE,
  runningBalance: false,
});

const perf = process.env.PERF ? test : test.skip;

perf(
  "key queries answer under the budget at 300,000 operations",
  async () => {
    const testDb = await createTestDatabase();
    const generation = createDb(testDb.url);
    try {
      await runMigrations(generation);
      const started = performance.now();
      const { accounts } = await generateOperations(generation.db, { workspaceId: "ws_perf" });
      const generated = performance.now() - started;
      await generation.close();
      const big = accounts[0].id;

      const explain = Boolean(process.env.PERF_EXPLAIN);
      if (explain) {
        // New connections log the plan of every statement over 50 ms (the server runs with auto_explain preloaded).
        const admin = createDb(serverUrl);
        const name = new URL(testDb.url).pathname.slice(1);
        await admin.db.execute(
          sql.raw(
            `alter database ${name} set auto_explain.log_min_duration = '50ms'; alter database ${name} set auto_explain.log_analyze = on; alter database ${name} set auto_explain.log_buffers = on`,
          ),
        );
        await admin.close();
      }

      const database = createDb(testDb.url);
      const scope = createScope(database, "ws_perf");
      const [{ n }] = [...(await database.db.execute(sql`select count(*)::int as n from operation`))] as { n: number }[];
      expect(n).toBe(300_000);

      const list = (query: Partial<OperationListQuery>) => () => scope.operations.list({ ...base(big), ...query });
      const workspaceList = (query: Partial<OperationListQuery>) => () => scope.operations.list({ ...base(undefined), ...query });
      // [name, run, budgeted]. Not budgeted, reported only: the lists of the whole workspace (a page of all operations
      // is out of the milestone; the dashboard only reads filtered lists of 20 rows). Searching "café" there matches
      // 15,000 rows, the heaviest case there is.
      const queries: [string, () => Promise<unknown>, boolean][] = [
        ["table date desc, running balance, page 1", list({ runningBalance: true }), true],
        [`table date desc, running balance, page ${DEEP_PAGE}`, list({ runningBalance: true, page: DEEP_PAGE }), true],
        [`table date asc, running balance, page ${DEEP_PAGE}`, list({ runningBalance: true, dir: "asc", page: DEEP_PAGE }), true],
        ["table date desc, page 1, total", list({}), true],
        ["sort amount desc, page 1", list({ sort: "amount" }), true],
        [`sort amount asc, page ${DEEP_PAGE}`, list({ sort: "amount", dir: "asc", page: DEEP_PAGE }), true],
        ["sort description asc, page 1", list({ sort: "description", dir: "asc" }), true],
        [`sort description desc, page ${DEEP_PAGE}`, list({ sort: "description", page: DEEP_PAGE }), true],
        ["filter cleared = yes", list({ cleared: true }), true],
        ["filter cleared = no", list({ cleared: false }), true],
        ["filter money in", list({ direction: "in" }), true],
        ["filter money out", list({ direction: "out" }), true],
        ["filter period (one year)", list({ from: day(-365), to: day(0) }), true],
        ["filter period + cleared + money out + amount sort", list({ from: day(-730), to: day(365), cleared: false, direction: "out", sort: "amount" }), true],
        ["search q accented query (café)", list({ q: "café" }), true],
        ["search q unaccented query, rare term (mollat)", list({ q: "mollat" }), true],
        ["search q, no match (zorglub)", list({ q: "zorglub" }), true],
        ["search q + sort amount (épicerie)", list({ q: "épicerie", sort: "amount" }), true],
        ["search q, whole workspace (café)", workspaceList({ q: "café" }), false],
        ["filter category (one of 8), page 1, total", list({ categoryId: "ws_perf_c1" }), true],
        [`filter category, sort amount desc`, list({ categoryId: "ws_perf_c2", sort: "amount" }), true],
        [`filter category, date asc, page 100`, list({ categoryId: "ws_perf_c3", dir: "asc", page: 100 }), true],
        ["filter subcategory", list({ subcategoryId: "ws_perf_c1_s1" }), true],
        ["filter category + subcategory", list({ categoryId: "ws_perf_c1", subcategoryId: "ws_perf_c1_s2" }), true],
        ["filter no category", list({ categoryId: NO_CATEGORY }), true],
        ["filter category + period (one year) + money out", list({ categoryId: "ws_perf_c4", from: day(-365), to: day(0), direction: "out" }), true],
        ["filter category + search q (café)", list({ categoryId: "ws_perf_c5", q: "café" }), true],
        ["filter category, whole workspace", workspaceList({ categoryId: "ws_perf_c6" }), true],
        ["filter no category, whole workspace", workspaceList({ categoryId: NO_CATEGORY }), true],
        ["balances: GET accounts (today and until)", async () => {
          const out = await listAccountsWithBalances(scope, { today: PERF_TODAY, until: day(31) });
          if (!out.ok) throw new Error("balances refused");
          return out;
        }, true],
        ["section To clear (not cleared, to today + 7, 20 rows)", workspaceList({ cleared: false, to: day(7), dir: "asc", pageSize: 20 }), true],
        ["section Recently cleared (today - 7 .. today, 20 rows)", workspaceList({ cleared: true, from: day(-7), to: day(0), pageSize: 20 }), true],
        ["total of the whole workspace list (page 1)", workspaceList({}), false],
      ];

      const measures: Measure[] = [];
      for (const [name, run, budgeted] of queries) {
        for (let i = 0; i < WARMUP; i++) await run();
        const times: number[] = [];
        for (let i = 0; i < TRIALS; i++) {
          const t = performance.now();
          await run();
          times.push(performance.now() - t);
        }
        measures.push({ name, median: median(times), max: Math.max(...times), budget: budgeted ? BUDGET_MS : Number.POSITIVE_INFINITY });
      }
      await database.close();

      const load = readFileSync("/proc/loadavg", "utf8").split(" ").slice(0, 3).join(" ");
      console.log(
        `\n300,000 operations (50,000 in the largest account) generated in ${(generated / 1000).toFixed(1)} s; ` +
          `${WARMUP} warm-up runs, median of ${TRIALS}; ${cpus().length} cores, load average ${load}` +
          `${explain ? "; auto_explain on, timings inflated" : ""}\n${formatTable(measures, BUDGET_MS)}\n`,
      );
      const over = measures.filter((m) => m.median >= m.budget).map((m) => `${m.name}: ${m.median.toFixed(1)} ms`);
      expect(over).toEqual([]);
    } finally {
      await testDb.drop();
    }
  },
  1_800_000,
);
