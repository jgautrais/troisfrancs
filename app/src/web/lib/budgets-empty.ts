/** A list as far as it is known: its size, "error" when it could not be fetched, null while it is not loaded. */
export type Count = number | "error" | null;

export type BudgetsState = "active" | "loading" | "error" | "idle" | "no-account" | "no-category" | "ready";

/**
 * What a place that shows Budgets has to say (DESIGN.md, "Budgets"). `shown` Budgets win; with none to show, `idle` when the
 * workspace has Budgets all the same, else the first missing prerequisite of a Budget (an account, then a category), else
 * `ready`. A list that is not loaded, or failed, is never taken for an empty one.
 */
export function budgetsState({ shown, budgets, accounts, categories }: { shown: number; budgets: Count; accounts: Count; categories: Count }): BudgetsState {
  if (shown > 0) return "active";
  // Each list only matters once the one before it says so.
  if (typeof budgets !== "number") return budgets === null ? "loading" : "error";
  if (budgets > 0) return "idle";
  if (typeof accounts !== "number") return accounts === null ? "loading" : "error";
  if (accounts === 0) return "no-account";
  if (typeof categories !== "number") return categories === null ? "loading" : "error";
  return categories === 0 ? "no-category" : "ready";
}
