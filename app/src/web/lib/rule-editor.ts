import type { ScheduleValues } from "./operations-api";
import { operationPayload, type OperationFields } from "./operation-form";
import type { Filing } from "./category-manage";
import type { RepeatFields } from "./recurrence-form";
import { ruleFieldsOfSchedule } from "./recurrence-scope";

/** The values the rule editor puts in the form: those of the Schedule, and the first date still to come. */
export interface RuleEditorValues {
  date: string;
  description: string;
  account: string;
  source: string;
  target: string;
  amount: number;
  filing: Filing;
  payeeId: string | null;
  estimated: boolean;
  repeat: RepeatFields;
}

export function ruleEditorValues(schedule: ScheduleValues, upcomingFrom: string): RuleEditorValues {
  return {
    date: upcomingFrom,
    description: schedule.description ?? "",
    account: schedule.accountId,
    source: schedule.accountId,
    target: schedule.targetAccountId ?? "",
    amount: schedule.amount,
    filing: { categoryId: schedule.categoryId, subcategoryId: schedule.subcategoryId },
    payeeId: schedule.payeeId,
    estimated: schedule.estimated,
    repeat: ruleFieldsOfSchedule(schedule),
  };
}

/** The content of the Schedule an operation form changes: what differs from the stored Schedule, without the date and the pointing (the rule owns them). */
export function operationRuleContent(fields: OperationFields, schedule: ScheduleValues) {
  const { date: _date, cleared: _cleared, ...content } = operationPayload(fields, {
    categoryId: schedule.categoryId,
    subcategoryId: schedule.subcategoryId,
    payeeId: schedule.payeeId,
    description: schedule.description,
    estimated: schedule.estimated,
  });
  return content;
}

export const transferRuleContent = (f: { source: string; target: string; amount: number; description: string }) => ({
  sourceAccountId: f.source,
  targetAccountId: f.target,
  amount: f.amount,
  description: f.description.trim() || null,
});
