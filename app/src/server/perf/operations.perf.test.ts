import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase, serverUrl } from "../test-db";
import { createIsolationFixture } from "../workspaces/isolation";
import { budgetListLines } from "../workspaces/budget-lines";
import { projectedRemainders, trackBudgets, withRemainders } from "../workspaces/budget-tracking";
import { categoryOverview, deleteCategory } from "../workspaces/categories";
import { balanceSeries } from "../workspaces/balance-series";
import { listAccountsWithBalances } from "../workspaces/financial-accounts";
import { createSchedule, refillWorkspace } from "../workspaces/schedules";
import { createScope, NO_CATEGORY, NO_PAYEE, NO_SUBCATEGORY, type OperationListQuery } from "../workspaces/scoped";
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

/** The Balance chart window: 11 months back and the current month to its end (the Budget remainders land on its last day). */
const monthStart = (offset: number) => new Date(Date.UTC(Number(PERF_TODAY.slice(0, 4)), Number(PERF_TODAY.slice(5, 7)) - 1 + offset, 1)).toISOString().slice(0, 10);
const SERIES_FROM = monthStart(-11);
const SERIES_TO = new Date(Date.parse(`${monthStart(1)}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

const base = (accountId: string | undefined): OperationListQuery => ({
  accountIds: accountId === undefined ? undefined : [accountId],
  sort: "date",
  dir: "desc",
  page: 1,
  pageSize: PAGE_SIZE,
  runningBalance: false,
});

const perf = process.env.PERF ? test : test.skip;

/**
 * How much the memory of the process may grow while a file of 300,000 operations is sent, in MiB. Measured: 43 for the
 * CSV (26 MiB sent), 33 for the JSON (108 MiB sent). Under the size of the JSON file, so that holding it whole fails,
 * with a bit more than twice the worst measure left to the garbage collector.
 */
const EXPORT_GROWTH_MB = 96;

// Before the queries: memory they would leave free in the process would hide the growth.
perf(
  "both exports of 300,000 operations are sent without holding them in memory",
  async () => {
    const testDb = await createTestDatabase();
    const database = createDb(testDb.url);
    let server: ReturnType<typeof Bun.serve> | undefined;
    try {
      await runMigrations(database);
      await generateOperations(database.db, { workspaceId: "ws_perf" });
      const setupToken = generateSetupToken();
      const baseUrl = "http://tf.test";
      const app = createApp({ version: "perf", webRoot: mkdtempSync(join(tmpdir(), "web-")), database, baseUrl, secret: "test-secret-test-secret-test-secret-0123", setupToken, access: { allowSignup: true } });
      // A real server and a client reading through the socket, as a download does.
      server = Bun.serve({ port: 0, fetch: (req, s) => app.fetch(req, s) });
      const fixture = await createIsolationFixture({ request: (path, init) => app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) }), database, baseUrl, setupToken });
      await database.db.execute(sql`insert into workspace_member (workspace_id, user_id, role) values ('ws_perf', ${fixture.a.userId}, 'owner')`);

      const download = async (path: string) => {
        Bun.gc(true);
        const before = process.memoryUsage.rss();
        let peak = before;
        const sample = () => (peak = Math.max(peak, process.memoryUsage.rss()));
        const timer = setInterval(sample, 20);
        const started = performance.now();
        const res = await fetch(`http://127.0.0.1:${server!.port}/api/workspaces/ws_perf${path}`, { headers: { cookie: fixture.a.cookie } });
        expect(res.status).toBe(200);
        let bytes = 0;
        let lines = 0;
        for await (const chunk of res.body!) {
          bytes += chunk.length;
          for (let i = chunk.indexOf(10); i !== -1; i = chunk.indexOf(10, i + 1)) lines += 1;
          sample();
        }
        clearInterval(timer);
        return { seconds: (performance.now() - started) / 1000, megabytes: bytes / 2 ** 20, lines, before: before / 2 ** 20, growth: (peak - before) / 2 ** 20 };
      };

      const csv = await download("/operations/export?locale=fr");
      const json = await download("/export");
      expect(csv.lines).toBe(300_001);
      const load = readFileSync("/proc/loadavg", "utf8").split(" ").slice(0, 3).join(" ");
      for (const [name, m] of [["CSV", csv], ["JSON", json]] as const) {
        console.log(`export ${name}, 300,000 operations: ${m.seconds.toFixed(1)} s, ${m.megabytes.toFixed(1)} MiB sent, memory ${m.before.toFixed(0)} MiB + ${m.growth.toFixed(0)} MiB at most; load average ${load}`);
      }
      expect(csv.growth).toBeLessThan(EXPORT_GROWTH_MB);
      expect(json.growth).toBeLessThan(EXPORT_GROWTH_MB);
    } finally {
      server?.stop(true);
      await database.close();
      await testDb.drop();
    }
  },
  900_000,
);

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
      const selection = accounts.slice(0, 3).map((a) => a.id);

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
      // The list as the route answers it: the "Budget remaining" lines (two Projected Budgets, one of them yearly) are placed among the rows.
      const withLines = (account: string | undefined, query: Partial<OperationListQuery>) => () => {
        const full = { ...base(account), ...query };
        return scope.operations.list({ ...full, budgetLines: budgetListLines(scope, full, PERF_TODAY) });
      };
      // A category to delete per run: some uncategorised operations are filed under it first (outside the timing) and
      // go back to none when it is deleted, so every run measures the same deletion.
      let spare = 0;
      const prepareDelete = (operations: number) => async () => {
        spare += 1;
        await database.db.execute(sql`insert into category (id, workspace_id, name, swatch) values (${`ws_perf_spare${spare}`}, 'ws_perf', ${`Spare ${spare}`}, 'blue')`);
        await database.db.execute(
          sql`update operation set category_id = ${`ws_perf_spare${spare}`} where id in (select id from operation where workspace_id = 'ws_perf' and category_id is null and transfer_id is null limit ${operations})`,
        );
      };
      const removeSpare = async () => {
        const out = await deleteCategory(scope, `ws_perf_spare${spare}`);
        if (!out.ok) throw new Error("delete refused");
        return out;
      };
      // Recurring operations: 20 Schedules (a few hundred Occurrences) over the loaded workspace, for the refill below.
      for (let i = 0; i < 20; i++) {
        const made = await createSchedule(
          scope,
          { accountId: big, amount: -(1000 + i), startDate: day(-100 + i), description: `Recurrence ${i}`, frequency: i % 4 === 0 ? "week" : "month" },
          PERF_TODAY,
        );
        if (!made.ok) throw new Error(`schedule refused: ${made.error}`);
      }
      // Budgets: a monthly one on a category, a Projected yearly one, a Projected monthly one on a subcategory, all in EUR (the follow-up sums once per currency).
      const budgetMonth = PERF_TODAY.slice(0, 7);
      const projectedOn = { amount: 30000, active: true, projected: true, accountId: big };
      for (const [categoryId, subcategoryId, period, first] of [
        ["ws_perf_c1", null, "month", { ...projectedOn, projected: false, accountId: null }],
        ["ws_perf_c2", null, "year", { ...projectedOn, amount: 900000 }],
        [null, "ws_perf_c1_s1", "month", projectedOn],
      ] as const) {
        const made = await scope.budgets.insert({ categoryId, subcategoryId, currency: "EUR", period, startMonth: budgetMonth, first });
        if (made === "exists") throw new Error("budget exists");
      }
      // [name, run, budgeted, prepare (not timed)]. Not budgeted, reported only: the deletion of 20,000 operations. The unfiltered list of the
      // whole workspace (page 1 and the total of its 300,000 rows) and its searches are budgeted:
      // "café" matches 20,000 rows (descriptions and payee names), the heaviest case there is.
      const queries: [string, () => Promise<unknown>, boolean, (() => Promise<void>)?][] = [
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
        ["filter estimated", list({ estimated: true }), true],
        ["filter estimated + not cleared + period (one year)", list({ estimated: true, cleared: false, from: day(-365), to: day(365) }), true],
        ["filter estimated, whole workspace", workspaceList({ estimated: true }), true],
        ["filter money in", list({ direction: "in" }), true],
        ["filter money out", list({ direction: "out" }), true],
        ["filter period (one year)", list({ from: day(-365), to: day(0) }), true],
        ["filter period + cleared + money out + amount sort", list({ from: day(-730), to: day(365), cleared: false, direction: "out", sort: "amount" }), true],
        ["search q accented query (café)", list({ q: "café" }), true],
        ["search q unaccented query, rare term (mollat)", list({ q: "mollat" }), true],
        ["search q, no match (zorglub)", list({ q: "zorglub" }), true],
        ["search q + sort amount (épicerie)", list({ q: "épicerie", sort: "amount" }), true],
        ["search q, whole workspace (café)", workspaceList({ q: "café" }), true],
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
        ["search q (payee name or description), accented (café)", list({ q: "café" }), true],
        ["search q (payee name or description), rare term (mollat)", list({ q: "mollat" }), true],
        ["search q (payee name or description), no match (zorglub)", list({ q: "zorglub" }), true],
        ["search q (payee name or description) + sort amount (épicerie)", list({ q: "épicerie", sort: "amount" }), true],
        ["search q (payee name or description), whole workspace (mollat)", workspaceList({ q: "mollat" }), true],
        ["filter payee, page 1, total", list({ payeeId: "ws_perf_p7" }), true],
        ["filter payee, sort amount desc", list({ payeeId: "ws_perf_p8", sort: "amount" }), true],
        ["filter payee, date asc, page 5", list({ payeeId: "ws_perf_p9", dir: "asc", page: 5 }), true],
        ["filter payee + period (one year) + money out", list({ payeeId: "ws_perf_p10", from: day(-365), to: day(0), direction: "out" }), true],
        ["filter payee, whole workspace", workspaceList({ payeeId: "ws_perf_p11" }), true],
        ["filter no payee", list({ payeeId: NO_PAYEE }), true],
        ["filter no payee, whole workspace", workspaceList({ payeeId: NO_PAYEE }), true],
        ["filter category + no subcategory", list({ categoryId: "ws_perf_c1", subcategoryId: NO_SUBCATEGORY }), true],
        ["filter category + no subcategory, whole workspace", workspaceList({ categoryId: "ws_perf_c2", subcategoryId: NO_SUBCATEGORY }), true],
        ["filter currency (every account), whole workspace", workspaceList({ currency: "EUR" }), true],
        ["filter currency (every account), whole workspace, sort amount desc", workspaceList({ currency: "EUR", sort: "amount" }), true],
        ["filter currency (no account), whole workspace", workspaceList({ currency: "USD" }), true],
        ["filter currency + category + no subcategory + money out, whole workspace", workspaceList({ currency: "EUR", categoryId: "ws_perf_c3", subcategoryId: NO_SUBCATEGORY, direction: "out" }), true],
        ["filter currency + search q (café), whole workspace", workspaceList({ currency: "EUR", q: "café" }), true],
        ["balances: GET accounts (today and until)", async () => {
          const out = await listAccountsWithBalances(scope, { today: PERF_TODAY, until: day(31) });
          if (!out.ok) throw new Error("balances refused");
          return out;
        }, true],
        ["balances: GET accounts projected up to the horizon (Budget remainders, two years)", async () => {
          const out = await listAccountsWithBalances(scope, { today: PERF_TODAY, until: day(400) });
          if (!out.ok) throw new Error("balances refused");
          return out;
        }, true],
        ["balances: GET accounts with the month net (from, until)", async () => {
          const out = await listAccountsWithBalances(scope, { today: PERF_TODAY, from: day(-30), until: day(0) });
          if (!out.ok) throw new Error("balances refused");
          return out;
        }, true],
        ["balances: GET accounts with the month net, transfers counted (preference on)", async () => {
          const out = await listAccountsWithBalances(scope, { today: PERF_TODAY, from: day(-30), until: day(0) }, { transfersInNet: true });
          if (!out.ok) throw new Error("balances refused");
          return out;
        }, true],
        ["balance series: 12 months (11 past + current month), every account", () => balanceSeries(scope, { from: SERIES_FROM, to: SERIES_TO, today: PERF_TODAY }), true],
        ["balance series: 12 months, the largest account", () => balanceSeries(scope, { from: SERIES_FROM, to: SERIES_TO, today: PERF_TODAY, accountIds: [big] }), true],
        ["section To clear (not cleared, to today + 7, 20 rows)", workspaceList({ cleared: false, to: day(7), dir: "asc", pageSize: 20 }), true],
        ["section Recently cleared (today - 7 .. today, 20 rows)", workspaceList({ cleared: true, from: day(-7), to: day(0), pageSize: 20 }), true],
        ["total of the whole workspace list (page 1)", workspaceList({}), true],
        ["summary: one year, one currency (aggregation)", () => scope.operations.summary({ from: day(-365), to: day(0), currency: "EUR" }), true],
        ["summary: one year, one currency, one account (its transfers cross the selection)", () => scope.operations.summary({ from: day(-365), to: day(0), currency: "EUR", accountIds: [big] }), true],
        ["summary: one year, one currency, three accounts (transfers inside)", () => scope.operations.summary({ from: day(-365), to: day(0), currency: "EUR", accountIds: selection }), true],
        ["summary: one year ahead with the Budget remainders (rows and remainders)", async () => {
          const [series, remainders] = await Promise.all([scope.operations.summary({ from: day(-30), to: day(335), currency: "EUR", today: PERF_TODAY }), projectedRemainders(scope, { today: PERF_TODAY, from: day(-30), to: day(335), currency: "EUR" })]);
          return withRemainders(series.rows, remainders);
        }, true],
        ["summary: one year ahead, one account, with the planned part (its transfers cross the selection)", () => scope.operations.summary({ from: day(-30), to: day(335), currency: "EUR", accountIds: [big], today: PERF_TODAY }), true],
        ["table with Budget lines: date desc, page 1, whole workspace", withLines(undefined, { to: day(31) }), true],
        ["table with Budget lines: date asc, page 100, whole workspace", withLines(undefined, { dir: "asc", page: 100, to: day(31) }), true],
        // No upper date: the lines run to the horizon (two calendar years of consumption to read for the yearly Budget): reported only.
        ["table with Budget lines: date desc, no upper date, whole workspace", withLines(undefined, {}), false],
        ["table with Budget lines: account, date desc, up to the end of next month", withLines(big, { to: day(60) }), true],
        ["table with Budget lines: sort amount desc, whole workspace", withLines(undefined, { sort: "amount" }), true],
        ["table date desc, page 1, total, three accounts", workspaceList({ accountIds: selection }), true],
        ["table sort amount desc, three accounts", workspaceList({ accountIds: selection, sort: "amount" }), true],
        ["summary: years and currencies (facets)", () => scope.operations.summaryFacets(), true],
        ["budgets: follow-up of the year (3 Budgets)", async () => {
          const out = await trackBudgets(scope, { year: PERF_TODAY.slice(0, 4), today: PERF_TODAY });
          if (!out.ok) throw new Error(out.error);
          return out;
        }, true],
        ["GET categories tree (8 categories, 24 subcategories)", () => categoryOverview(scope), true],
        // The daily refill when nothing is missing (the usual case): reads the slots of each Schedule and the workspace total once.
        ["refill: nothing to create (20 Schedules)", () => refillWorkspace(scope, PERF_TODAY), true],
        // Creating a daily Schedule writes its ~570 Occurrences (to the end of next year) in one transaction: reported only.
        ["create a daily Schedule (about 570 Occurrences)", () => createSchedule(scope, { accountId: big, amount: -5, startDate: day(0), description: "Daily", frequency: "day" }, PERF_TODAY), false],
        // The cost of the deletion itself, whatever the size of the workspace: the count must not read it all.
        ["delete category (100 operations)", removeSpare, true, prepareDelete(100)],
        // Detaching 20,000 operations rewrites each row and its indexes (trigger of the migration): reported only.
        ["delete category (20,000 operations)", removeSpare, false, prepareDelete(20_000)],
      ];

      const measures: Measure[] = [];
      for (const [name, run, budgeted, prepare] of queries) {
        for (let i = 0; i < WARMUP; i++) {
          await prepare?.();
          await run();
        }
        const sample = async () => {
          const times: number[] = [];
          for (let i = 0; i < TRIALS; i++) {
            await prepare?.();
            const t = performance.now();
            await run();
            times.push(performance.now() - t);
          }
          return { median: median(times), max: Math.max(...times) };
        };
        const budget = budgeted ? BUDGET_MS : Number.POSITIVE_INFINITY;
        let result = await sample();
        // A line over its budget is measured once more (a noisy machine): the second measure decides, the table shows both.
        if (result.median >= budget) {
          const first = result;
          result = await sample();
          measures.push({ name, ...result, budget, first });
          continue;
        }
        measures.push({ name, ...result, budget });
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
