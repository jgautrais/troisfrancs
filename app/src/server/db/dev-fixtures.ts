import type { FixtureSet } from "./fixtures";

export const SEED_USER = { name: "Sample User", email: "sample@example.com", password: "sample-password" } as const;

/**
 * Sample data of the development seed. Dates are relative to the day it is loaded (see `fixtures.ts`).
 * The user gets "Personnel" (blue) as the Default workspace when the account is created; the set adds "Association".
 */
export const devFixtures: FixtureSet = {
  accounts: [{ ...SEED_USER, role: "user" }],
  tables: {
    workspace: [{ id: "SampleAssoc1", name: "Association", color: "ochre" }],
    workspace_member: [{ workspaceId: "SampleAssoc1", userId: { $user: SEED_USER.email }, role: "owner" }],
  },
};
