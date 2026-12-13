/** The Preferences of the signed-in user, as `GET /api/me` and `PATCH /api/me/preferences` return them. */
export interface Preferences {
  transfersInNet: boolean;
  addButton: boolean;
}

/** Saves a partial change and returns the complete Preferences the server answered, null when it refused. */
export type SavePreferences = (patch: Partial<Preferences>) => Promise<Preferences | null>;

/** One change saved at once: the new state when the server accepted it, the previous one (`saved: false`) when the request failed. */
export async function changePreference<K extends keyof Preferences>(
  current: Preferences,
  key: K,
  value: Preferences[K],
  save: SavePreferences,
): Promise<{ preferences: Preferences; saved: boolean }> {
  try {
    const preferences = await save({ [key]: value } as Partial<Preferences>);
    return preferences ? { preferences, saved: true } : { preferences: current, saved: false };
  } catch {
    return { preferences: current, saved: false };
  }
}

/** The language saved at once: the new one when the server accepted it, the previous one (`saved: false`) when the request failed. */
export async function changeLocale<L extends string>(
  current: L,
  next: L,
  save: (locale: L) => Promise<string | null>,
): Promise<{ locale: L; saved: boolean }> {
  try {
    return (await save(next)) === null ? { locale: next, saved: true } : { locale: current, saved: false };
  } catch {
    return { locale: current, saved: false };
  }
}
