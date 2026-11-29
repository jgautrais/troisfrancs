const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** Length of every generated identifier. */
export const ID_LENGTH = 12;

// Largest multiple of 62 that fits in a byte: bytes at or above it are dropped so each character is uniform.
const LIMIT = 248;

/**
 * Generates an opaque identifier: 12 random base62 characters (`[0-9A-Za-z]`) from a cryptographic source.
 * This is the identifier generator of every business entity (workspaces and all future tables); the
 * authentication tables keep the identifiers of their library.
 */
export function generateId(): string {
  let id = "";
  while (id.length < ID_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(ID_LENGTH * 2))) {
      if (byte >= LIMIT) continue;
      id += ALPHABET[byte % 62];
      if (id.length === ID_LENGTH) break;
    }
  }
  return id;
}
