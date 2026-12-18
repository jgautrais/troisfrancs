<script lang="ts">
  import BalanceChart from "../components/BalanceChart.svelte";
  import type { BalanceAccount } from "../lib/balance-chart";

  const TODAY = "2026-12-17";
  const range = (from: string, to: string): string[] => {
    const out: string[] = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
    return out;
  };
  /** Deterministic daily balances: a slow drift, a salary on the 1st, a step on the last day of the month (Budget remainders). */
  function walk(days: string[], start: number, seed: number, step: number): number[] {
    let v = start;
    let s = seed;
    return days.map((d) => {
      s = (s * 1103515245 + 12345) % 2147483648;
      v += ((s % 2001) - 1000) * step * 0.4;
      if (d.endsWith("-01")) v += step * 6_000;
      const next = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 8);
      if (d.slice(0, 8) !== next) v -= step * 4_500;
      return Math.round(v);
    });
  }
  const make = (days: string[]): BalanceAccount[] => [
    { id: "chk", name: "Checking", swatch: "blue", values: walk(days, 182_000, 7, 1) },
    { id: "sav", name: "Savings", swatch: "teal", values: walk(days, 540_000, 3, 0.2) },
    { id: "cash", name: "Cash", swatch: "ochre", values: walk(days, 12_000, 11, 0.1) },
    { id: "card", name: "Credit card (a very long account name to wrap)", swatch: "plum", values: walk(days, -48_000, 5, 0.4) },
    { id: "joint", name: "Joint", swatch: "brick", values: walk(days, 90_000, 9, 0.5) },
  ];

  const short = range("2026-12-01", "2027-01-31");
  const long = range("2026-01-01", "2026-12-31");
  const shortAccounts = make(short);
  const longAccounts = make(long);
  const flat: BalanceAccount[] = [{ id: "a", name: "Empty account", swatch: "slate", values: short.map(() => 0) }];
  const allFuture = range("2027-02-01", "2027-03-31");
</script>

<main style="max-width: 56rem; margin: 0 auto; padding: var(--space-4); background: var(--bg-card); color: var(--ink-body); font-family: var(--font-sans);">
  <h1 style="font-size: var(--text-xl);">Balance chart (development example)</h1>

  <h2>Short, 3 accounts, clickable legend (local)</h2>
  <BalanceChart title="Balance over time" days={short} accounts={shortAccounts.slice(0, 3)} today={TODAY} currency="EUR" height={220} />

  <h2>Long, 5 accounts, clickable legend (local)</h2>
  <BalanceChart title="Balance over time" days={long} accounts={longAccounts} today={TODAY} currency="EUR" view="long" height={260} />

  <h2>One account (account page)</h2>
  <BalanceChart title="Balance over time" days={short} accounts={shortAccounts.slice(1, 2)} today={TODAY} currency="EUR" height={200} legend="none" singleLine="account" />

  <h2>Flat line</h2>
  <BalanceChart title="Balance over time" days={short} accounts={flat} today={TODAY} currency="EUR" height={160} legend="none" />

  <h2>Wholly in the future</h2>
  <BalanceChart title="Balance over time" days={allFuture} accounts={make(allFuture).slice(0, 2)} today={TODAY} currency="USD" height={160} />

  <h2>Empty, one day</h2>
  <BalanceChart title="Balance over time" days={[]} accounts={flat} today={TODAY} currency="EUR" height={120} />
  <BalanceChart title="Balance over time" days={["2026-12-17"]} accounts={[{ id: "a", name: "One day", swatch: "olive", values: [1234] }]} today={TODAY} currency="EUR" height={120} legend="none" />
</main>
