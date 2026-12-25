/**
 * Money: pure functions, no DOM, no Svelte, usable by the server and the web app alike.
 *
 * An amount is always an integer in the minor unit of its currency (cents for EUR, whole yen for
 * JPY): never a float, never a decimal. Text only exists at the edge: `parseAmount` turns what a
 * person typed into minor units, `formatAmount` and friends turn minor units into text. Nothing
 * here does decimal arithmetic; decimals are handled as digit strings.
 *
 * Overview:
 *   currencyDigits(currency)                      decimals of a currency (2 for EUR, 0 for JPY)
 *   MAX_MINOR, isValidMinor(x), minorBoundsError  bounds, to reuse in the API validation
 *   parseAmount(text, locale, currency)           typed text -> { ok, minor } | { ok: false, error }
 *   formatAmount(minor, locale, currency)         display text, e.g. "−1 234,56 €"
 *   formatAmountWhole(minor, locale, currency)    display text in whole units, e.g. "1 235 €" (rounded half up)
 *   formatAmountPlain(minor, locale, currency)    number only, no currency, no grouping: to
 *                                                 prefill an input; parseAmount reads it back
 *   formatAmountSpoken(minor, locale, currency)   for screen readers: "moins 1 234,56 euros"
 */

/** Largest absolute amount accepted anywhere, in minor units. */
export const MAX_MINOR = 10 ** 12;

/** True MINUS SIGN, used instead of the ASCII hyphen when displaying a negative amount. */
export const MINUS = "−";

/** Locale tag; the app ships `en` and `fr`, any BCP 47 tag works. */
export type MoneyLocale = string;

/** Number of decimals of a currency, from the platform (no home-made table). Throws RangeError on an invalid code. */
export function currencyDigits(currency: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

// ---- Bounds ----

/** True when `value` is an integer of minor units with |value| <= MAX_MINOR. Narrows `unknown`, made for JSON bodies. */
export function isValidMinor(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= MAX_MINOR;
}

/** Why `value` is not a valid amount of minor units, or null when it is valid. */
export function minorBoundsError(value: unknown): "not-integer" | "out-of-range" | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return "not-integer";
  return Math.abs(value) > MAX_MINOR ? "out-of-range" : null;
}

// ---- Parsing ----

export type ParseError =
  | "empty" // nothing typed (or only a sign)
  | "invalid" // not a number
  | "too-many-decimals" // more decimals than the currency has
  | "out-of-range"; // |x| > MAX_MINOR

export type ParseResult = { ok: true; minor: number } | { ok: false; error: ParseError };

type Token =
  | { kind: "sign"; negative: boolean }
  | { kind: "digits"; text: string }
  | { kind: "separator" }
  | { kind: "unknown"; text: string };

/**
 * First step of parsing: splits the text into tokens. Whitespace (spaces, thin, no-break) is
 * dropped. This is the extension point for expressions (`12+3`): add operator tokens here and a
 * step between `tokenize` and `toMinor`.
 */
export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  for (const m of input.matchAll(/\s+|[-−]|\d+|[,.]|[^]/gu)) {
    const s = m[0];
    if (/^\s+$/u.test(s)) continue;
    if (s === "-" || s === MINUS) tokens.push({ kind: "sign", negative: true });
    else if (/^\d+$/u.test(s)) {
      const last = tokens[tokens.length - 1];
      if (last?.kind === "digits") last.text += s; // "1 234": whitespace only groups digits
      else tokens.push({ kind: "digits", text: s });
    }
    else if (s === "," || s === ".") tokens.push({ kind: "separator" });
    else tokens.push({ kind: "unknown", text: s });
  }
  return tokens;
}

/**
 * Typed text to minor units. Both `,` and `.` are decimal separators; spaces are ignored; the
 * sign is `-` or `−` (U+2212), leading only; `-0` gives 0. At most `currencyDigits(currency)`
 * decimals, |x| <= MAX_MINOR. Digits are handled as strings, never through `parseFloat`.
 * `locale` is accepted for symmetry with the formatters and for future locale-aware rules; it
 * does not change the result today. Throws RangeError on an invalid currency code.
 */
export function parseAmount(input: string, _locale: MoneyLocale, currency: string): ParseResult {
  const digits = currencyDigits(currency);
  const tokens = tokenize(input);
  if (tokens.length === 0) return { ok: false, error: "empty" };

  let i = 0;
  let negative = false;
  if (tokens[0]!.kind === "sign") {
    negative = true;
    i = 1;
  }
  const rest = tokens.slice(i);
  if (rest.length === 0) return { ok: false, error: "empty" };

  // Expected shape: digits [separator [digits]] | separator digits. Anything else is invalid.
  let intPart = "";
  let fracPart = "";
  const [a, b, c, ...more] = rest;
  if (a?.kind === "digits" && b === undefined) intPart = a.text;
  else if (a?.kind === "digits" && b?.kind === "separator" && c === undefined) intPart = a.text;
  else if (a?.kind === "digits" && b?.kind === "separator" && c?.kind === "digits" && more.length === 0) {
    intPart = a.text;
    fracPart = c.text;
  } else if (a?.kind === "separator" && b?.kind === "digits" && c === undefined) fracPart = b.text;
  else return { ok: false, error: "invalid" };
  return toMinor(negative, intPart, fracPart, digits);
}

function toMinor(negative: boolean, intPart: string, fracPart: string, digits: number): ParseResult {
  if (fracPart.length > digits) return { ok: false, error: "too-many-decimals" };
  const int = intPart.replace(/^0+/, "");
  if (int.length > String(MAX_MINOR).length) return { ok: false, error: "out-of-range" };
  const magnitude = Number(int + fracPart.padEnd(digits, "0") || "0");
  if (magnitude > MAX_MINOR) return { ok: false, error: "out-of-range" };
  return { ok: true, minor: negative && magnitude !== 0 ? -magnitude : magnitude };
}

// ---- Formatting ----

/** Display accepts any safe integer, not only the input bound: a total of several accounts may exceed MAX_MINOR. */
function assertMinor(minor: number): void {
  if (!Number.isSafeInteger(minor)) throw new RangeError(`Amount must be a safe integer of minor units, got ${minor}`);
}

/** Exact decimal string of |minor| in the currency's precision ("1234.56"), no float division. */
export function decimalString(minor: number, digits: number): string {
  const abs = String(Math.abs(minor));
  if (digits === 0) return abs;
  const padded = abs.padStart(digits + 1, "0");
  return `${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

/** Intl output for the exact decimal value of `minor`, with the minus sign replaced by U+2212. */
function formatExact(minor: number, locale: MoneyLocale, currency: string, options: Intl.NumberFormatOptions, shown?: number): string {
  assertMinor(minor);
  const digits = currencyDigits(currency);
  const nf = new Intl.NumberFormat(locale, {
    ...options,
    minimumFractionDigits: shown ?? digits,
    maximumFractionDigits: shown ?? digits,
  });
  // A string argument is formatted as an exact decimal (no float rounding).
  const value = `${minor < 0 ? "-" : ""}${decimalString(minor, digits)}`;
  return nf
    .formatToParts(value as unknown as number)
    .map((p) => (p.type === "minusSign" ? MINUS : p.value))
    .join("");
}

/**
 * Display text through Intl, currency included, with a true minus sign: `−€3.00` (en),
 * `−3,00 €` (fr), `1 234,56 $US` (fr, USD; grouping and the space before the symbol are
 * narrow no-break spaces). Zero has no sign. Throws RangeError unless `minor` is a safe integer of
 * minor units (beyond MAX_MINOR is fine: a total can exceed the bound of one amount), so a decimal can never get through by mistake.
 */
export function formatAmount(minor: number, locale: MoneyLocale, currency: string): string {
  return formatExact(minor, locale, currency, { style: "currency", currency });
}

/**
 * Like `formatAmount` with no decimals: the exact decimal value goes through Intl, which rounds it half up (`1 235 €` for
 * 1234.56). For labels where the cents are noise; the result carries the same grouping and spaces as `formatAmount`.
 */
export function formatAmountWhole(minor: number, locale: MoneyLocale, currency: string): string {
  return formatExact(minor, locale, currency, { style: "currency", currency }, 0);
}

/**
 * The number alone: no currency, no grouping, decimal mark of the locale, `−` for negatives
 * (`−1234,56`). Meant to prefill an input; `parseAmount` reads it back. `{ grouping: true }` adds
 * the thousands separator (`−1 234,56`), which `parseAmount` also reads back.
 */
export function formatAmountPlain(
  minor: number,
  locale: MoneyLocale,
  currency: string,
  { grouping = false }: { grouping?: boolean } = {},
): string {
  return formatExact(minor, locale, currency, { style: "decimal", useGrouping: grouping });
}

const MINUS_WORD: Record<string, string> = { en: "minus", fr: "moins" };

/**
 * Text for screen readers: the currency by name and the sign as a word, `moins 1 234,56 euros`
 * (fr), `minus 1,234.56 euros` (en). Put it in an `aria-label` or visually hidden text.
 */
export function formatAmountSpoken(minor: number, locale: MoneyLocale, currency: string): string {
  const text = formatExact(Math.abs(minor), locale, currency, { style: "currency", currency, currencyDisplay: "name" });
  if (minor >= 0) return text;
  const word = MINUS_WORD[locale.toLowerCase().split("-")[0]!] ?? MINUS_WORD.en!;
  return `${word} ${text}`;
}
