/** ISO 4217 codes the runtime knows: three upper-case letters, listed by `Intl.supportedValuesOf`. */
export function knownCurrencies(): string[] {
  return Intl.supportedValuesOf("currency").filter((c) => /^[A-Z]{3}$/.test(c));
}

let known: ReadonlySet<string> | undefined;
/** Same rule on the server and in the web app. */
export function isCurrencyCode(value: unknown): value is string {
  known ??= new Set(knownCurrencies());
  return typeof value === "string" && known.has(value);
}
