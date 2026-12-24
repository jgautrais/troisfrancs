import { eq, sql } from "drizzle-orm";
import type { Database } from "./db";
import { user } from "./db/schema";
import { DEFAULT_SESSION_LIMITS, isSessionIdle, isSessionMax, type SessionIdle, type SessionMax } from "../shared/session-limits";

/** The Preferences of a User: the only definition of their keys, values and defaults. */
const DEFINITIONS: { [K in keyof Preferences]: Definition<Preferences[K]> } = {
  /** Whether the Net counts the two sides of Transfers. */
  transfersInNet: { initial: false, accepts: (value) => typeof value === "boolean", patchable: true },
  // The limits of the sessions have their own route: lengthening one needs a proof (see `current-session.ts`).
  sessionIdle: { initial: DEFAULT_SESSION_LIMITS.idle, accepts: isSessionIdle, patchable: false },
  sessionMax: { initial: DEFAULT_SESSION_LIMITS.max, accepts: isSessionMax, patchable: false },
};

interface Definition<T> {
  initial: T;
  accepts: (value: unknown) => boolean;
  /** Whether `PATCH /api/me/preferences` may change it. */
  patchable: boolean;
}

export interface Preferences {
  transfersInNet: boolean;
  sessionIdle: SessionIdle;
  sessionMax: SessionMax;
}
type Key = keyof Preferences;

const keys = Object.keys(DEFINITIONS) as Key[];

/** The complete Preferences of a stored value: a missing or unaccepted value reads as its default, a key no longer defined is ignored. */
export function readPreferences(stored: unknown): Preferences {
  const source = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  return Object.fromEntries(
    keys.map((key) => [key, DEFINITIONS[key].accepts(source[key]) ? source[key] : DEFINITIONS[key].initial]),
  ) as unknown as Preferences;
}

/** A partial object of patchable keys with accepted values, or null when the body is anything else. */
export function parsePatch(body: unknown): Partial<Preferences> | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const patch: Partial<Preferences> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!(keys as string[]).includes(key)) return null;
    const definition = DEFINITIONS[key as Key];
    if (!definition.patchable || !definition.accepts(value)) return null;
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
