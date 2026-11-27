import type { Locale } from "./format";

export const baseLocale: Locale = "en";
const supported: readonly Locale[] = ["en", "fr"];

/** First supported language in the browser's preference order, English otherwise. */
export function pickLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const lang = tag.toLowerCase().split("-")[0] as Locale;
    if (supported.includes(lang)) return lang;
  }
  return baseLocale;
}
