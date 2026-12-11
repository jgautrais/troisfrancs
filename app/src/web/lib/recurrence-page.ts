import { ruleFrequencyText, type RuleTexts } from "./recurrence-form";
import { ruleFieldsOfSchedule, ruleSentenceStart, type ScheduleRule } from "./recurrence-scope";

/** A Schedule as `GET /schedules?today=` lists it: its default content, its rule, and what it holds today. */
export interface ScheduleItem extends ScheduleRule {
  id: string;
  /** The account of each occurrence; the source account of a schedule of transfers. */
  accountId: string;
  /** The account a transfer reaches (`amount` is then absolute); null or absent for a schedule of transactions. */
  targetAccountId?: string | null;
  /** Signed, minor units (absolute for a transfer). */
  amount: number;
  description: string | null;
  payeeId: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
  payeeName: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  /** First Occurrence that is not Settled; null once none is left (the rule is ended). */
  nextDate: string | null;
  upcoming: number;
  exceptions: number;
  settled: number;
}

export const isEnded = (s: Pick<ScheduleItem, "nextDate">): boolean => s.nextDate === null;

/** The order of the page: the nearest next date first, the ended rules last (the latest to end first). */
export function sortSchedules(items: readonly ScheduleItem[]): ScheduleItem[] {
  return [...items].sort((a, b) => {
    if (isEnded(a) !== isEnded(b)) return isEnded(a) ? 1 : -1;
    if (a.nextDate !== null && b.nextDate !== null && a.nextDate !== b.nextDate) return a.nextDate < b.nextDate ? -1 : 1;
    if (isEnded(a) && (a.endDate ?? "") !== (b.endDate ?? "")) return (a.endDate ?? "") < (b.endDate ?? "") ? 1 : -1;
    return scheduleLabel(a).localeCompare(scheduleLabel(b), "en", { sensitivity: "base" });
  });
}

/** What names the rule: its description, or its payee when it has none. */
export const scheduleLabel = (s: Pick<ScheduleItem, "description" | "payeeName">, transferLabel = ""): string => s.description?.trim() || s.payeeName || transferLabel;

/** Under the label: the payee (when the description is the label) and the category, "Payee · Category › Subcategory". */
export function scheduleSubline(s: Pick<ScheduleItem, "description" | "payeeName" | "categoryName" | "subcategoryName"> & { targetAccountId?: string | null }, transferLabel = ""): string {
  // A transfer has no payee and no category: the line says what it is ("Virement"), when a description names it.
  if (s.targetAccountId) return s.description?.trim() ? transferLabel : "";
  const parts: string[] = [];
  if (s.description?.trim() && s.payeeName) parts.push(s.payeeName);
  if (s.categoryName) parts.push(s.subcategoryName ? `${s.categoryName} › ${s.subcategoryName}` : s.categoryName);
  return parts.join(" · ");
}

/** The Frequency column: "Tous les mois, le 5". The space before a day number is a no-break space, so the number never wraps alone ("le 15", "day 5"). */
export const scheduleFrequency = (s: ScheduleItem, texts: RuleTexts): string =>
  ruleFrequencyText(ruleFieldsOfSchedule(s), ruleSentenceStart(s), texts).replace(/\b(le|day) (?=\d)/g, "$1\u00a0");

/** The Fin column: "sans fin" or "jusqu'au 14/03/2030". */
export const scheduleEnd = (s: Pick<ScheduleItem, "endDate">, texts: RuleTexts): string => (s.endDate ? texts.end("date", s.endDate, 0) : texts.end("none", "", 0));

/** What the confirmation of a stop or a deletion tells: how many go, how many stay. */
export interface ConfirmCounts {
  /** Open Occurrences deleted. */
  upcoming: number;
  /** Settled Occurrences kept (they become ordinary transactions when the rule is deleted). */
  settled: number;
}

export const confirmCounts = (s: Pick<ScheduleItem, "upcoming" | "settled">): ConfirmCounts => ({ upcoming: s.upcoming, settled: s.settled });

/** The server's error codes of a stop, a deletion or a list: the message key. */
export function pageErrorKey(code: string): string {
  switch (code) {
    case "schedule_not_found": return "recur_page_error_gone";
    case "no_upcoming_occurrence": return "recur_page_error_ended";
    default: return "recur_page_error_generic";
  }
}
