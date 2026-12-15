import { workspaceCall } from "./api";
import type { Budget, DashboardTracking, TrackingYear } from "./budgets-page";

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/budgets`;

/** Each call returns the result, or the error code of the server ("network" when unreachable). */
export type Outcome<T> = { value: T } | { code: string };

/** The Budgets of a workspace, null when the request fails. */
export async function fetchBudgets(workspaceId: string): Promise<Budget[] | null> {
  const out = await workspaceCall(base(workspaceId), "GET");
  return out.ok ? out.body.budgets : null;
}

/** The follow-up of every Budget over a calendar year (consumed, amount in force and remainder per month). */
export async function fetchTracking(workspaceId: string, year: number, today: string): Promise<TrackingYear | null> {
  const out = await workspaceCall(`${base(workspaceId)}/tracking?year=${year}&today=${today}`, "GET");
  return out.ok ? out.body : null;
}

export async function fetchBudgetTracking(workspaceId: string, id: string, year: number, today: string): Promise<TrackingYear | null> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}/tracking?year=${year}&today=${today}`, "GET");
  return out.ok ? out.body : null;
}

export async function createBudget(workspaceId: string, body: Record<string, unknown>): Promise<Outcome<Budget>> {
  const out = await workspaceCall(base(workspaceId), "POST", body);
  return out.ok ? { value: out.body } : { code: out.code };
}

export async function reviseBudget(workspaceId: string, id: string, body: Record<string, unknown>): Promise<Outcome<Budget>> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}`, "PATCH", body);
  return out.ok ? { value: out.body } : { code: out.code };
}

/** Null on success, else the error code. */
export async function deleteBudget(workspaceId: string, id: string): Promise<string | null> {
  const out = await workspaceCall(`${base(workspaceId)}/${encodeURIComponent(id)}`, "DELETE");
  return out.ok ? null : out.code;
}

/** The Budgets active now with their follow-up of the current year, in one request (the home page). */
export async function fetchActiveBudgets(workspaceId: string, today: string): Promise<DashboardTracking | null> {
  const out = await workspaceCall(`${base(workspaceId)}/dashboard?today=${today}`, "GET");
  return out.ok ? out.body : null;
}
