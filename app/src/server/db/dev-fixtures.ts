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
  "Remboursement mutuelle": ["Santé"],
  "Réparation vélo": ["Transports"],
  "Billets de train": ["Transports"],
};

/** Long on purpose (97 characters): exercises truncation and wrapping of the payee name in lists and pickers. */
export const LONG_PAYEE = "Atelier coopératif de réparation de vélos et d'équipements de mobilité douce de l'Île-de-Ré Ouest";

/** Payee of the operations of "Personnel", by description. The others (market stalls, cafés, transfers...) have none. */
const PAYEE_OF: Record<string, string> = {
  Salaire: "Employeur SA",
  Loyer: "Propriétaire",
  Internet: "Free",
  "Abonnement vidéo": "Netflix",
  "Salle de sport": "Basic-Fit",
  Électricité: "EDF",
  "Assurance habitation": "MAIF",
  "Forfait mobile": "Orange",
  Supermarché: "Carrefour",
  "Supermarché bio": "Biocoop",
  Boulangerie: "Boulangerie Martin",
  Pharmacie: "Pharmacie du Centre",
  "Remboursement mutuelle": "MGEN",
  "Billets de train": "SNCF",
  Restaurant: "Le Bistrot du Coin",
  Cinéma: "UGC",
  Librairie: "Fnac",
  "Réparation vélo": LONG_PAYEE,
};

/** Payee of the operations of "Association", by description; the others (members' fees, cakes sold...) have none. */
const ASSOCIATION_PAYEE_OF: Record<string, string> = {
  "Location de la salle": "Mairie de Saint-Brieuc",
  "Subvention communale": "Mairie de Saint-Brieuc",
  "Assurance association": "MAIF",
  "Matériel d'atelier": "Leroy Merlin",
  "Impression des affiches": "Imprimerie Dupont",
  "Boissons pour l'assemblée": "Carrefour",
  Fournitures: "Bureau Vallée",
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
  checking(-40, 5_400, "Remboursement mutuelle");
  for (let i = 0; i < 22; i++) {
    const days = -88 + 4 * i;
    checking(days, -(2_400 + ((i * 1_731) % 6_200)), `${SHOPS[i % SHOPS.length]}`, days <= -4);
  }
  const savings = (days: number, amount: number, description: string, cleared?: boolean) =>
    rows.push(op(PERSONAL, "Livret A", days, amount, description, cleared));
  savings(-45, 1_275, "Intérêts");
  const card = (days: number, amount: number, description: string, cleared?: boolean) =>
    rows.push(op(PERSONAL, "Carte de crédit", days, amount, description, cleared));
  for (const [days, amount, description] of [
    [-77, -4_290, "Restaurant"], [-69, -5_980, "Vêtements"], [-58, -2_450, "Cinéma"], [-47, -9_900, "Pharmacie"],
    [-39, -3_680, "Restaurant"], [-28, -7_250, "Librairie"], [-17, -4_120, "Restaurant"], [-11, -12_600, "Réparation vélo"],
    [-4, -2_890, "Café"], [-2, -5_340, "Restaurant"], [2, -3_900, "Billets de train"],
  ] as [number, number, string][]) card(days, amount, description);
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
  // Every third operation of a payee keeps no description, so that all states exist: description only,
  // payee only and both (an operation needs at least one of them).
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const description = String(row.description);
    const personal = row.workspaceId === PERSONAL;
    const picked = personal ? CATEGORY_OF[description] : undefined;
    const payeeName = (personal ? PAYEE_OF : ASSOCIATION_PAYEE_OF)[description];
    const n = seen.get(description) ?? 0;
    seen.set(description, n + 1);
    const withPayee = payeeName ? { ...row, payeeId: { $payee: payeeName }, ...(n % 3 === 2 ? { description: null } : {}) } : row;
    if (!picked) return withPayee;
    const [name, sub] = picked;
    return { ...withPayee, categoryId: { $category: name }, ...(sub ? { subcategoryId: { $subcategory: sub } } : {}) };
  });
}

/**
 * Transfers of "Personnel", created by the transfer service (both sides at once, one date and one cleared flag):
 * monthly savings (two cleared, one of today to clear), card refunds, and a future one without description.
 * All between accounts of one currency (EUR). The operations "Virement..." of the list used to be written by hand, in pairs.
 */
export function sampleTransfers(): Row[] {
  const transfer = (source: string, target: string, days: number, amount: number, description?: string, cleared = days <= -3): Row => ({
    workspaceId: PERSONAL,
    sourceAccountId: { $account: source },
    targetAccountId: { $account: target },
    date: { $days: days, $as: "date" },
    amount,
    ...(description === undefined ? {} : { description }),
    cleared,
  });
  return [
    transfer("Compte courant", "Livret A", -60, 20_000, "Épargne mensuelle"),
    transfer("Compte courant", "Livret A", -30, 20_000, "Épargne mensuelle"),
    transfer("Compte courant", "Livret A", 0, 20_000, "Épargne mensuelle"),
    transfer("Compte courant", "Carte de crédit", -50, 30_000, "Remboursement carte"),
    transfer("Compte courant", "Carte de crédit", -20, 30_000, "Remboursement carte"),
    transfer("Compte courant", "Livret A", 15, 10_000),
  ];
}

/** Payees of the two sample workspaces: a new workspace has none. One of "Personnel" has a name of 97 characters. */
export function samplePayees(): Row[] {
  const of = (workspaceId: unknown, names: Record<string, string>) => [...new Set(Object.values(names))].map((name) => ({ workspaceId, name }));
  return [...of(PERSONAL, PAYEE_OF), ...of(ASSOCIATION, ASSOCIATION_PAYEE_OF)];
}

/** Categories of the "Personnel" workspace only: a new workspace has none. One swatch is shared on purpose; "Santé" is mixed (expenses and a refund). */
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
    payee: samplePayees(),
    operation: sampleOperations(),
  },
  transfers: sampleTransfers(),
};
