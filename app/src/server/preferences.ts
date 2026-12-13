import { eq, sql } from "drizzle-orm";
import type { Database } from "./db";
import { user } from "./db/schema";

/** The Preferences of a User: the only definition of their keys, types and defaults. */
const DEFINITIONS = {
  /** Whether the Net counts the two sides of Transfers. */
  transfersInNet: false,
  /** Whether a floating add button is shown on mobile. */
  addButton: true,
};

export type Preferences = typeof DEFINITIONS;
type Key = keyof Preferences;

const keys = Object.keys(DEFINITIONS) as Key[];

/** The complete Preferences of a stored value: a missing key reads as its default, a key no longer defined is ignored. */
export function readPreferences(stored: unknown): Preferences {
  const source = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const out = { ...DEFINITIONS };
  for (const key of keys) {
    if (typeof source[key] === typeof DEFINITIONS[key]) (out[key] as unknown) = source[key];
  }
  return out;
}

/** A partial object of known keys with values of the right type, or null when the body is anything else. */
export function parsePatch(body: unknown): Partial<Preferences> | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const patch: Partial<Preferences> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!(keys as string[]).includes(key) || typeof value !== typeof DEFINITIONS[key as Key]) return null;
    (patch[key as Key] as unknown) = value;
  }
  return patch;
}

/** The Preferences of a user, by id. */
export async function userPreferences(database: Database, userId: string): Promise<Preferences> {
  const [row] = await database.db.select({ preferences: user.preferences }).from(user).where(eq(user.id, userId));
  return readPreferences(row?.preferences);
}

/** Merges a patch into the stored Preferences and returns the complete result. The database merges in one statement: two concurrent patches of different keys cannot lose one another. */
export async function mergePreferences(database: Database, userId: string, patch: Partial<Preferences>): Promise<Preferences> {
  const [saved] = await database.db
    .update(user)
    .set({ preferences: sql`${user.preferences} || ${JSON.stringify(patch)}::jsonb` })
    .where(eq(user.id, userId))
    .returning({ preferences: user.preferences });
  return readPreferences(saved?.preferences);
}
