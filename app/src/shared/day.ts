/**
 * True for a real calendar day written "YYYY-MM-DD", years 0001 to 9999 (the database refuses year 0000).
 * Past and future are both fine; 2026-02-30 is not a day. The one validator of the server and the web app.
 */
export function isValidDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

/** A calendar day plus `count` days (negative: before), never shifted by a time zone. */
export function addDays(day: string, count: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
}
