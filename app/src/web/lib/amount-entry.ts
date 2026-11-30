/**
 * Cash-register entry of an amount: pure logic, no DOM. Digits enter from the right, so the
 * decimal mark never has to be typed (`1 2 3 4 5 6` reads `1 234,56`). The state is the absolute
 * value in minor units plus a sign; the field text is always rebuilt from it, never the other way
 * round, and nothing here knows about a caret or a selection: a digit can never replace what was
 * already typed. Parsing, bounds and formatting come from `shared/money`.
 *
 * Overview:
 *   entryFromMinor / entryToMinor    the integer of minor units (or null: empty field) in and out
 *   pushDigit, backspace, toggleSign, setSign, clearEntry
 *   pasteText                        a pasted amount, through parseAmount
 *   applyInput                       one `beforeinput` event of the browser
 *   entryFromFieldText               fallback when an event could not be cancelled
 *   entryText                        the number shown in the field (no currency, grouped)
 */
import { MAX_MINOR, MINUS, formatAmountPlain, parseAmount, type MoneyLocale, type ParseError } from "../../shared/money";

export type Entry = {
  /** Absolute value in minor units, or null while the field is empty. */
  magnitude: number | null;
  negative: boolean;
};

/** Why a key or a paste was refused; the entry is left as it was. */
export type EntryError = Exclude<ParseError, "empty"> | "invalid";

export type Step = { entry: Entry; error: EntryError | null };

export const emptyEntry = (): Entry => ({ magnitude: null, negative: false });

export const clearEntry = (): Entry => ({ magnitude: 0, negative: false });

export function entryFromMinor(minor: number | null): Entry {
  if (minor === null) return emptyEntry();
  return { magnitude: Math.abs(minor), negative: minor < 0 };
}

/** Minor units, null when empty; `-0` is 0. */
export function entryToMinor(entry: Entry): number | null {
  if (entry.magnitude === null) return null;
  return entry.magnitude === 0 || !entry.negative ? 0 + entry.magnitude : -entry.magnitude;
}

export function setSign(entry: Entry, negative: boolean): Entry {
  return { ...entry, negative };
}

export function toggleSign(entry: Entry): Entry {
  return setSign(entry, !entry.negative);
}

/** Appends a digit on the right. Past the bound, the digit is refused. */
export function pushDigit(entry: Entry, digit: number): Step {
  const next = (entry.magnitude ?? 0) * 10 + digit;
  if (next > MAX_MINOR) return { entry, error: "out-of-range" };
  return { entry: { ...entry, magnitude: next }, error: null };
}

/** Removes the last digit; an empty field stays empty, the sign is kept. */
export function backspace(entry: Entry): Entry {
  if (entry.magnitude === null) return entry;
  return { ...entry, magnitude: Math.floor(entry.magnitude / 10) };
}

/** A pasted amount replaces the value, sign included. */
export function pasteText(entry: Entry, text: string, locale: MoneyLocale, currency: string): Step {
  const parsed = parseAmount(text, locale, currency);
  if (parsed.ok) return { entry: entryFromMinor(parsed.minor), error: null };
  return { entry, error: parsed.error === "empty" ? "invalid" : parsed.error };
}

/**
 * Last resort for a keyboard whose events cannot be cancelled (composition): rebuilds the amount
 * from the digits of the field text, in order, and keeps the sign.
 */
export function entryFromFieldText(entry: Entry, text: string): Step {
  const digits = text.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  if (digits.length > String(MAX_MINOR).length || Number(digits || "0") > MAX_MINOR) return { entry, error: "out-of-range" };
  return { entry: { ...entry, magnitude: Number(digits || "0") }, error: null };
}

/** The number shown in the field: grouped, decimals of the currency, no sign, no currency. Empty when null. */
export function entryText(entry: Entry, locale: MoneyLocale, currency: string): string {
  if (entry.magnitude === null) return "";
  return formatAmountPlain(entry.magnitude, locale, currency, { grouping: true });
}

export type InputEventData = { inputType: string; data: string | null };

/**
 * Applies one `beforeinput` event of the field (the caller always cancels it and redraws from the
 * result). Typed characters: a digit appends, `-` or `−` toggles the sign, `+` makes it positive,
 * the rest is ignored. Deleting removes the last digit, cutting resets to zero, a paste is read as
 * a whole amount. Any other input type changes nothing.
 */
export function applyInput(entry: Entry, event: InputEventData, ctx: { locale: MoneyLocale; currency: string }): Step {
  const { inputType, data } = event;
  if (inputType === "insertText" || inputType === "insertCompositionText") {
    let current = entry;
    for (const char of data ?? "") {
      if (char >= "0" && char <= "9") {
        const step = pushDigit(current, Number(char));
        if (step.error) return { entry: current, error: step.error };
        current = step.entry;
      } else if (char === "-" || char === MINUS) current = toggleSign(current);
      else if (char === "+") current = setSign(current, false);
    }
    return { entry: current, error: null };
  }
  if (inputType === "deleteContentBackward" || inputType === "deleteContentForward") return { entry: backspace(entry), error: null };
  if (inputType.startsWith("delete")) return { entry: clearEntry(), error: null };
  if (inputType === "insertFromPaste" || inputType === "insertFromDrop" || inputType === "insertReplacementText") {
    return pasteText(entry, data ?? "", ctx.locale, ctx.currency);
  }
  return { entry, error: null };
}
