export type Projection = "month" | "year";

/** The choices of the projected balance selector, the default first. */
export const PROJECTIONS: Projection[] = ["month", "year"];

/** The last day of the month or of the year of `today` ("YYYY-MM-DD", the day of the browser). */
export function projectionDate(kind: Projection, today: string): string {
  const [year, month] = today.split("-").map(Number);
  if (kind === "year") return `${String(year).padStart(4, "0")}-12-31`;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

/**
 * Whether the projected balance is approximate: the server says an estimated operation is among those it adds up
 * (`projectedEstimated`, null or absent without a projection date). Balance and cleared balance are never approximate.
 */
export const projectedIsApproximate = (source: { projectedEstimated?: boolean | null }): boolean => source.projectedEstimated === true;
