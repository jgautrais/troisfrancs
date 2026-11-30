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
    // Amounts are integers in minor units (cents; yen have none). "Personnel" is the Default workspace, by name.
    financial_account: [
      { workspaceId: { $workspace: "Personnel" }, name: "Compte courant", color: "blue", currency: "EUR", openingBalance: 124_350 },
      { workspaceId: { $workspace: "Personnel" }, name: "Livret A", color: "teal", currency: "EUR", openingBalance: 850_000 },
      { workspaceId: { $workspace: "Personnel" }, name: "Carte de crédit", color: "brick", currency: "EUR", openingBalance: -32_075 },
      { workspaceId: { $workspace: "Personnel" }, name: "Travel USD", color: "ochre", currency: "USD", openingBalance: 215_000 },
      { workspaceId: "SampleAssoc1", name: "Trésorerie", color: "plum", currency: "EUR", openingBalance: 420_000 },
      { workspaceId: "SampleAssoc1", name: "Caisse", color: "olive", currency: "EUR", openingBalance: 6_500 },
    ],
  },
};
