<script lang="ts">
  import FlowChart from "../components/FlowChart.svelte";
  import type { CategoryNode } from "../lib/category-manage";
  import { monthsOfYear, type SummaryApiRow, type SummaryTransferRow } from "../lib/summary-table";

  const months = monthsOfYear(2026);
  const cat = (id: string, name: string, swatch: string, subs: string[] = []): CategoryNode => ({
    id,
    name,
    swatch,
    operationCount: 0,
    subcategories: subs.map((s) => ({ id: `${id}-${s}`, categoryId: id, name: s, operationCount: 0 })),
  });
  const tree: CategoryNode[] = [
    cat("pay", "Salary", "teal"),
    cat("extra", "Side income", "olive"),
    cat("home", "Housing", "blue", ["Rent", "Electricity", "Internet", "Insurance", "Repairs"]),
    cat("food", "Groceries", "olive", ["Supermarket", "Market", "Bakery"]),
    cat("health", "Health", "plum", ["Dentist", "Pharmacy", "Physio", "Optician", "Mutual insurance"]),
    cat("fun", "Leisure and a rather long category name to test the margin", "ochre", ["Sport", "Cinema", "Books"]),
    cat("move", "Transport", "brick", ["Fuel", "Train"]),
    cat("misc", "Miscellaneous", "slate"),
  ];
  const row = (month: string, categoryId: string | null, subcategoryId: string | null, direction: "in" | "out", total: number, extra: Partial<SummaryApiRow> = {}): SummaryApiRow => ({ month, categoryId, subcategoryId, direction, total, estimated: 0, ...extra });
  const rows: SummaryApiRow[] = [];
  for (const mo of months) {
    rows.push(row(mo, "pay", null, "in", 320000), row(mo, "extra", null, "in", 25000), row(mo, "home", "home-Rent", "out", 110000), row(mo, "home", "home-Electricity", "out", 6000), row(mo, "home", "home-Internet", "out", 3000));
    rows.push(row(mo, "food", "food-Supermarket", "out", 38000), row(mo, "food", "food-Market", "out", 9000), row(mo, "health", "health-Dentist", "out", 4000), row(mo, "health", "health-Pharmacy", "out", 3000));
    rows.push(row(mo, "fun", "fun-Sport", "out", 6000), row(mo, "fun", "fun-Cinema", "out", 700), row(mo, "fun", "fun-Books", "out", 500), row(mo, "move", "move-Fuel", "out", 12000), row(mo, "move", "move-Train", "out", 4000), row(mo, null, null, "out", 8000));
  }
  rows.push(row("2026-12", "home", "home-Insurance", "out", 400), row("2026-12", "home", "home-Repairs", "out", 300), row("2026-12", "home", null, "out", 15000, { remainder: 15000 }));
  const transfers: SummaryTransferRow[] = months.map((month) => ({ month, accountId: "sav", total: -40000, estimated: 0 }));
  const accounts = [{ id: "sav", name: "Savings" }];
  const base = { workspaceId: "w1", tree, accounts, months, currency: "EUR" };
  const expensesOnly = rows.filter((r) => r.direction === "out");
  const wide = { ...base, rows, transfers };
</script>

<main style="max-width: 80rem; margin: 0 auto; padding: var(--space-4); background: var(--bg-card); color: var(--ink-body); font-family: var(--font-sans);">
  <h1 style="font-size: var(--text-xl);">Money flow chart (development example)</h1>

  <h2 style="margin-top: var(--space-6);" id="income-and-expenses">Income and expenses, with transfers, 2026</h2>
  <FlowChart input={wide} period="2026" onopen={(href) => console.log(href)} />

  <h2 style="margin-top: var(--space-6);" id="expenses-only">Expenses only (drawn from savings)</h2>
  <FlowChart input={{ ...base, rows: expensesOnly, transfers: [] }} period="2026" />

  <h2 style="margin-top: var(--space-6);" id="one-month">One month, December 2026</h2>
  <FlowChart input={{ ...wide, month: "2026-12" }} period="December 2026" />

  <h2 style="margin-top: var(--space-6);" id="empty">Empty period</h2>
  <FlowChart input={{ ...base, rows: [], transfers: [] }} period="2026" />
</main>
