import type { FixtureSet } from "./fixtures";

export const SEED_USER = { name: "Sample User", email: "sample@example.com", password: "sample-password" } as const;

type Row = Record<string, unknown>;

const PERSONAL = { $workspace: "Personnel" };
const ASSOCIATION = "SampleAssoc1";

/** One operation; dated `days` from the day of loading. Only the past can be cleared (by default up to 3 days ago). */
const op = (workspaceId: unknown, account: string, days: number, amount: number, description: string, cleared = days <= -3): Row => ({
  workspaceId,
  accountId: { $account: account },
  date: { $days: days, $as: "date" },
  amount,
  description,
  cleared,
});

/** Category (and subcategory) of the operations of "Personnel", by description. The others stay without category. */
const CATEGORY_OF: Record<string, [string, string?]> = {
  Loyer: ["Logement"],
  "Assurance habitation": ["Logement"],
  Électricité: ["Logement", "Énergie"],
  Internet: ["Abonnements"],
  "Abonnement vidéo": ["Abonnements"],
  "Forfait mobile": ["Abonnements"],
  "Salle de sport": ["Loisirs"],
  Cinéma: ["Loisirs", "Culture"],
  Librairie: ["Loisirs", "Culture"],
  Supermarché: ["Courses"],
  "Supermarché bio": ["Courses"],
  Boulangerie: ["Courses"],
  Primeur: ["Courses"],
  Marché: ["Courses", "Marché"],
  Restaurant: ["Restaurants"],
  Café: ["Restaurants"],
  Pharmacie: ["Santé", "Pharmacie"],
  "Réparation vélo": ["Transports"],
  "Billets de train": ["Transports"],
};

const SHOPS = ["Supermarché", "Marché", "Boulangerie", "Primeur", "Supermarché bio"];

/**
 * About three months of operations, relative to the day of loading: cleared ones, uncleared ones, overdue ones
 * (uncleared and in the past), some within the next 7 days and some further on (next month's rent).
 * Amounts are integers in minor units, each in the currency of its account.
 */
export function sampleOperations(): Row[] {
  const rows: Row[] = [];
  const checking = (days: number, amount: number, description: string, cleared?: boolean) =>
    rows.push(op(PERSONAL, "Compte courant", days, amount, description, cleared));
  for (const days of [-84, -54, -24, 6]) checking(days, 248_000, "Salaire");
  for (const days of [-80, -50, -20, 10, 40]) checking(days, -78_000, "Loyer");
  for (const days of [-75, -45, -15, 15]) checking(days, -3_999, "Internet");
  for (const days of [-70, -40, -10, 20]) checking(days, -1_399, "Abonnement vidéo");
  for (const days of [-66, -36, -6, 24]) checking(days, -2_990, "Salle de sport");
  checking(-9, -6_420, "Électricité");
  checking(-5, -18_450, "Assurance habitation");
  checking(3, -4_500, "Forfait mobile");
  checking(-60, -20_000, "Virement vers Livret A");
  checking(-30, -20_000, "Virement vers Livret A");
  checking(0, -20_000, "Virement vers Livret A");
  checking(-50, -30_000, "Remboursement carte");
  checking(-20, -30_000, "Remboursement carte");
  for (let i = 0; i < 22; i++) {
    const days = -88 + 4 * i;
    checking(days, -(2_400 + ((i * 1_731) % 6_200)), `${SHOPS[i % SHOPS.length]}`, days <= -4);
  }
  const savings = (days: number, amount: number, description: string, cleared?: boolean) =>
    rows.push(op(PERSONAL, "Livret A", days, amount, description, cleared));
  savings(-60, 20_000, "Virement depuis le compte courant");
  savings(-30, 20_000, "Virement depuis le compte courant");
  savings(0, 20_000, "Virement depuis le compte courant");
  savings(-45, 1_275, "Intérêts");
  const card = (days: number, amount: number, description: string, cleared?: boolean) =>
    rows.push(op(PERSONAL, "Carte de crédit", days, amount, description, cleared));
  for (const [days, amount, description] of [
    [-77, -4_290, "Restaurant"], [-69, -5_980, "Vêtements"], [-58, -2_450, "Cinéma"], [-47, -9_900, "Pharmacie"],
    [-39, -3_680, "Restaurant"], [-28, -7_250, "Librairie"], [-17, -4_120, "Restaurant"], [-11, -12_600, "Réparation vélo"],
    [-4, -2_890, "Café"], [-2, -5_340, "Restaurant"], [2, -3_900, "Billets de train"],
  ] as [number, number, string][]) card(days, amount, description);
  card(-50, 30_000, "Remboursement depuis le compte courant");
  card(-20, 30_000, "Remboursement depuis le compte courant");
  const usd = (days: number, amount: number, description: string, cleared?: boolean) =>
    rows.push(op(PERSONAL, "Travel USD", days, amount, description, cleared));
  usd(-62, -48_000, "Flights");
  usd(-41, -32_500, "Hotel deposit");
  usd(-12, -8_450, "Museum passes");
  usd(5, -21_000, "Hotel balance");
  usd(30, -15_000, "Car rental");
  const treasury = (days: number, amount: number, description: string, cleared?: boolean) =>
    rows.push(op(ASSOCIATION, "Trésorerie", days, amount, description, cleared));
  for (const days of [-82, -52, -22, 8]) treasury(days, 45_000, "Cotisations");
  for (const days of [-78, -48, -18, 12, 42]) treasury(days, -22_000, "Location de la salle");
  treasury(-33, -9_800, "Assurance association");
  treasury(-8, 60_000, "Subvention communale");
  treasury(-1, -14_300, "Matériel d'atelier");
  treasury(4, -7_500, "Impression des affiches");
  const cash = (days: number, amount: number, description: string, cleared?: boolean) =>
    rows.push(op(ASSOCIATION, "Caisse", days, amount, description, cleared));
  cash(-70, 8_400, "Vente de gâteaux");
  cash(-44, 12_650, "Vide-grenier");
  cash(-26, -3_200, "Boissons pour l'assemblée");
  cash(-7, 6_900, "Buvette du tournoi");
  cash(1, -2_500, "Fournitures");
  return rows.map((row) => {
    const picked = row.workspaceId === PERSONAL ? CATEGORY_OF[String(row.description)] : undefined;
    if (!picked) return row;
    const [name, sub] = picked;
    return { ...row, categoryId: { $category: name }, ...(sub ? { subcategoryId: { $subcategory: sub } } : {}) };
  });
}

/** Categories of the "Personnel" workspace only: a new workspace has none. One swatch is shared on purpose. */
export function sampleCategories(): Row[] {
  return [
    { name: "Courses", swatch: "olive" },
    { name: "Logement", swatch: "blue" },
    { name: "Transports", swatch: "slate" },
    { name: "Santé", swatch: "plum" },
    { name: "Loisirs", swatch: "ochre" },
    { name: "Restaurants", swatch: "brick" },
    { name: "Abonnements", swatch: "slate" },
  ].map((row) => ({ workspaceId: PERSONAL, ...row }));
}

export function sampleSubcategories(): Row[] {
  return [
    ["Courses", "Marché"],
    ["Logement", "Énergie"],
    ["Santé", "Pharmacie"],
    ["Santé", "Médecin"],
    ["Loisirs", "Culture"],
  ].map(([category, name]) => ({ workspaceId: PERSONAL, categoryId: { $category: category }, name }));
}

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
    category: sampleCategories(),
    subcategory: sampleSubcategories(),
    operation: sampleOperations(),
  },
};
