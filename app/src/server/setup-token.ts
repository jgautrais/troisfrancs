import { randomBytes, timingSafeEqual } from "node:crypto";

// No look-alike characters (0/O, 1/I) so the token can be typed from the logs.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** One-time token for the first-use page, generated again at every start. */
export function generateSetupToken(length = 12) {
  const bytes = randomBytes(length);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export function tokensMatch(expected: string, given: string) {
  const a = Buffer.from(expected);
  const b = Buffer.from(given.trim().toUpperCase());
  return a.length === b.length && timingSafeEqual(a, b);
}
