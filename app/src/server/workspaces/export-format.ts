import { currencyDigits, decimalString } from "../../shared/money";

export type CsvLocale = "fr" | "en";

const SEPARATOR = { fr: ";", en: "," } as const;
const DECIMAL_MARK = { fr: ",", en: "." } as const;

// `currencyDigits` builds an Intl formatter: once per currency, not once per line.
const digitsByCurrency = new Map<string, number>();

/** A number for a spreadsheet: ASCII minus, no grouping, the decimals of the currency. Digits only, never a float. */
export function csvAmount(minor: number, currency: string, locale: CsvLocale): string {
  let digits = digitsByCurrency.get(currency);
  if (digits === undefined) digitsByCurrency.set(currency, (digits = currencyDigits(currency)));
  return `${minor < 0 ? "-" : ""}${decimalString(minor, digits).replace(".", DECIMAL_MARK[locale])}`;
}

/** A free text: one a spreadsheet would run as a formula is made literal. Never for an amount. */
export const csvText = (value: string | null): string => (value === null ? "" : /^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

/** One line of RFC 4180. */
export function csvLine(cells: readonly string[], locale: CsvLocale): string {
  const separator = SEPARATOR[locale];
  return `${cells.map((c) => (c.includes(separator) || /["\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(separator)}\r\n`;
}

/** `<workspace><suffix>`, without what a file system refuses. */
export function exportFileName(workspaceName: string, suffix: string): string {
  const name = workspaceName.replace(/[\u0000-\u001f\u007f-\u009f/\\:*?"<>|]/g, "").trim();
  return `${name || "workspace"}${suffix}`;
}

/** `Content-Disposition` of a download (RFC 6266), for a name from `exportFileName`. */
export function attachment(fileName: string): string {
  const name = fileName.toWellFormed();
  const ascii = name.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\x20-\x7e]/gu, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
