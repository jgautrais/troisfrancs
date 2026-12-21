<script lang="ts">
  import FlowDrill from "../components/FlowDrill.svelte";
  import type { FlowInput } from "../lib/flow-model";
  import { monthsOfYear, type SummaryApiRow, type SummaryTransferRow } from "../lib/summary-table";
  import type { CategoryNode } from "../lib/category-manage";

  let { only = null }: { only?: string | null } = $props();

  const months = monthsOfYear(2026);
  const cat = (id: string, name: string, swatch: string, subs: string[] = []): CategoryNode => ({
    id,
    name,
    swatch,
    operationCount: 0,
    subcategories: subs.map((s) => ({ id: `${id}-${s}`, categoryId: id, name: s, operationCount: 0 })),
  });
  const row = (categoryId: string | null, subcategoryId: string | null, direction: "in" | "out", total: number, remainder?: number): SummaryApiRow => ({ month: "2026-03", categoryId, subcategoryId, direction, total, estimated: 0, ...(remainder ? { remainder } : {}) });
  const accounts = [{ id: "a1", name: "Livret A" }];
  const transfers: SummaryTransferRow[] = [{ month: "2026-03", accountId: "a1", total: -30_000, estimated: 0 }];
  const base = { workspaceId: "w1", accounts, months, currency: "EUR" };

  const tree: CategoryNode[] = [
    cat("pay", "Salary", "olive"),
    cat("side", "Side income", "teal"),
    cat("home", "Housing", "blue", ["Rent", "Energy", "Insurance", "Repairs", "Internet", "Water"]),
    cat("food", "Food", "ochre", ["Groceries", "Restaurants"]),
    cat("fun", "Leisure", "plum", ["Sport", "Cinema"]),
    cat("health", "Health", "brick"),
    cat("misc", "Other", "slate"),
  ];
  const standard: Omit<FlowInput, "labels" | "openOthers"> = {
    ...base,
    tree,
    transfers,
    rows: [
      row("pay", null, "in", 320_000), row("side", null, "in", 40_000), row(null, null, "in", 5_000),
      row("home", "home-Rent", "out", 120_000), row("home", "home-Energy", "out", 12_000), row("home", "home-Insurance", "out", 9_000),
      row("home", "home-Repairs", "out", 1_500), row("home", "home-Internet", "out", 1_500), row("home", "home-Water", "out", 1_000), row("home", null, "out", 5_000),
      row("food", "food-Groceries", "out", 60_000), row("food", "food-Restaurants", "out", 25_000),
      row("fun", "fun-Sport", "out", 8_000), row("fun", "fun-Cinema", "out", 2_000, 1_000),
      row("health", null, "out", 18_000, 6_000), row("misc", null, "out", 4_000), row(null, null, "out", 2_500),
    ],
  };
  const longName = "A category whose name is a hundred characters long to check that nothing widens the page of the phone, ok";
  const long: Omit<FlowInput, "labels" | "openOthers"> = {
    ...base,
    tree: [cat("pay", longName, "olive"), cat("big", longName, "blue", [longName, "Short"])],
    transfers: [],
    rows: [row("pay", null, "in", 1_234_567_890), row("big", `big-${longName}`, "out", 900_000_000), row("big", "big-Short", "out", 100_000_000)],
  };
  const drawn: Omit<FlowInput, "labels" | "openOthers"> = { ...standard, rows: standard.rows.filter((r) => r.categoryId !== "side" && r.categoryId !== "pay") };
  const empty: Omit<FlowInput, "labels" | "openOthers"> = { ...standard, rows: [], transfers: [] };
  const cases: [string, string, Omit<FlowInput, "labels" | "openOthers">][] = [
    ["standard", "Standard", standard],
    ["long", "Very long names", long],
    ["drawn", "Negative balance (from savings)", drawn],
    ["empty", "Empty", empty],
  ];
</script>

<main style="max-width: 30rem; margin: 0 auto; padding: var(--space-4); background: var(--bg-card); color: var(--ink-body); font-family: var(--font-sans);">
  <h1 style="font-size: var(--text-xl);">Mobile money flow (development example)</h1>
  {#each cases.filter(([id]) => !only || only === id) as [id, title, data] (id)}
    <h2 style="font-size: var(--text-lg); margin-top: var(--space-6);">{title}</h2>
    <FlowDrill input={data} />
  {/each}
</main>
