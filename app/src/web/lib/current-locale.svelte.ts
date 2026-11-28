import { setLocale } from "../paraglide/runtime";
import type { Locale } from "./format";

/**
 * The language is a plain variable in the message runtime, not reactive: the app
 * renders inside `{#key currentLocale.value}` so changing it re-renders every message.
 */
export const currentLocale = $state<{ value: Locale }>({ value: "en" });

export function applyLocale(locale: Locale) {
  setLocale(locale, { reload: false });
  document.documentElement.lang = locale;
  currentLocale.value = locale;
}
