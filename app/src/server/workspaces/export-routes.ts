import { Hono, type Context } from "hono";
import { isValidDay } from "../../shared/day";
import type { Database } from "../db";
import { ownsAccounts } from "./account-ids";
import { attachment, csvAmount, csvLine, csvText, exportFileName, type CsvLocale } from "./export-format";
import { snapshotStream } from "./export-stream";
import { parseOperationsQuery } from "./operations-list";
import { WORKSPACE_NOT_FOUND, type WorkspaceEnv } from "./routes";
import { exportQueries, type CsvRow, type ExportedRow } from "./scoped/export";

/** Changes when a file of the previous format could not be read the same way. */
const FORMAT_VERSION = 1;

export interface ExportSettings {
  /** Milliseconds a client may read nothing; default 5 minutes (iOS Safari asks before it reads). */
  stallMs?: number;
  /** Exports running at once on this instance; default 3, out of the 10 connections of the pool. */
  max?: number;
}

const HEADERS: Record<CsvLocale, string[]> = {
  fr: ["Date", "Compte", "Devise", "Montant", "Bénéficiaire", "Libellé", "Catégorie", "Sous-catégorie", "Pointée", "Estimée", "Virement"],
  en: ["Date", "Account", "Currency", "Amount", "Payee", "Description", "Category", "Subcategory", "Cleared", "Estimated", "Transfer"],
};
const YES_NO: Record<CsvLocale, [string, string]> = { fr: ["oui", "non"], en: ["yes", "no"] };

function csvRow(row: CsvRow, locale: CsvLocale): string {
  const [yes, no] = YES_NO[locale];
  return csvLine(
    [
      row.date,
      csvText(row.account),
      row.currency,
      csvAmount(row.amount, row.currency, locale),
      csvText(row.payee),
      csvText(row.description),
      csvText(row.category),
      csvText(row.subcategory),
      row.cleared ? yes : no,
      row.estimated ? yes : no,
      row.transferId ?? "",
    ],
    locale,
  );
}

async function* csvChunks(batches: AsyncIterable<CsvRow[]>, locale: CsvLocale) {
  // The byte order mark: Excel reads the accents with it.
  yield `\ufeff${csvLine(HEADERS[locale], locale)}`;
  for await (const rows of batches) yield rows.map((r) => csvRow(r, locale)).join("");
}

async function* jsonChunks(head: object, collections: [string, () => AsyncIterable<ExportedRow[]>][]) {
  yield JSON.stringify(head).slice(0, -1);
  for (const [name, batches] of collections) {
    yield `,${JSON.stringify(name)}:[`;
    let separator = "";
    for await (const rows of batches()) {
      yield separator + rows.map((r) => JSON.stringify(r)).join(",");
      separator = ",";
    }
    yield "]";
  }
  yield "}\n";
}

/** `GET /:id/operations/export` (CSV of the filtered operations) and `GET /:id/export` (the workspace as JSON). */
export function exportRoutes({ database, today, version, settings = {} }: { database: Database; today: () => string; version: string; settings?: ExportSettings }) {
  const { stallMs = 5 * 60_000, max = 3 } = settings;
  let running = 0;
  const routes = new Hono<WorkspaceEnv>();

  type OpenExport = Parameters<typeof snapshotStream<"account_not_found" | "workspace_not_found">>[2];

  /** The export, or for HEAD its status and headers alone: no place taken, no transaction opened. */
  async function send(c: Context<WorkspaceEnv>, file: { type: string; name: string }, check: () => Promise<boolean>, open: OpenExport) {
    const headers = { "content-type": `${file.type}; charset=utf-8`, "content-disposition": attachment(file.name) };
    if (running >= max) return c.json({ error: "export_busy" }, 503);
    if (c.req.method === "HEAD") return (await check()) ? c.body(null, 200, headers) : c.json({ error: "account_not_found" }, 404);
    running += 1;
    // Bun closes a connection idle for 10 seconds; the stall delay of the export replaces it. Absent in tests.
    (c.env as { timeout?: (req: Request, seconds: number) => void } | undefined)?.timeout?.(c.req.raw, 0);
    const out = await snapshotStream(database, { stallMs, signal: c.req.raw.signal, onEnd: () => void (running -= 1) }, open);
    if (!("error" in out)) return c.body(out.body, 200, headers);
    // The workspace can be deleted after the middleware found it: the same answer as if it never was.
    return c.json(out.error === "workspace_not_found" ? WORKSPACE_NOT_FOUND : { error: out.error }, 404);
  }

  /** The day naming the file: the browser's, else the server's; undefined when it is not a day. */
  const day = (params: URLSearchParams) => {
    const value = params.get("today") ?? today();
    return isValidDay(value) ? value : undefined;
  };
  const invalid = { error: "invalid_query" } as const;

  routes.get("/:id/operations/export", async (c) => {
    const params = new URL(c.req.url).searchParams;
    const query = parseOperationsQuery(params);
    const locale = params.get("locale");
    const date = day(params);
    if (!query || (locale !== "fr" && locale !== "en") || !date) return c.json(invalid, 400);
    const scope = c.get("scope");
    const name = exportFileName(c.get("workspace").name, `-transactions-${date}.csv`);
    const owns = async (accounts: Parameters<typeof ownsAccounts>[0]) => query.accountIds === undefined || ownsAccounts(accounts, query.accountIds);
    return send(c, { type: "text/csv", name }, () => owns(scope.accounts), async (tx) => {
      const reads = exportQueries(tx, scope.workspaceId);
      if (!(await reads.workspace())) return { error: "workspace_not_found" };
      if (!(await owns(reads.accounts))) return { error: "account_not_found" };
      return { chunks: csvChunks(await reads.operations(query), locale) };
    });
  });

  routes.get("/:id/export", async (c) => {
    const date = day(new URL(c.req.url).searchParams);
    if (!date) return c.json(invalid, 400);
    const scope = c.get("scope");
    const name = exportFileName(c.get("workspace").name, `-${date}.json`);
    return send(c, { type: "application/json", name }, async () => true, async (tx) => {
      const reads = exportQueries(tx, scope.workspaceId);
      const workspace = await reads.workspace();
      if (!workspace) return { error: "workspace_not_found" };
      const head = { format: "troisfrancs-workspace", formatVersion: FORMAT_VERSION, exportedAt: new Date().toISOString(), appVersion: version, workspace };
      return { chunks: jsonChunks(head, reads.collections()) };
    });
  });

  return routes;
}
