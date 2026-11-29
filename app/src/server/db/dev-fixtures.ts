import type { FixtureSet } from "./fixtures";

export const SEED_USER = { name: "Sample User", email: "sample@example.com", password: "sample-password" } as const;

/** Sample data of the development seed. Dates are relative to the day it is loaded (see `fixtures.ts`). */
export const devFixtures: FixtureSet = {
  accounts: [{ ...SEED_USER, role: "user" }],
  tables: {},
};
