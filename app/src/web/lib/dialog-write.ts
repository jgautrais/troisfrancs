import {
  createOperation,
  repeatOperation,
  updateOperation,
  updateSchedule,
  type ScheduleValues,
} from "./operations-api";
import { createTransfer, deleteTransfer, deleteTransferOccurrence, repeatTransfer, updateTransfer, type StoredTransfer } from "./transfers-api";
import { operationPayload, type OperationFields, type OperationValues } from "./operation-form";
import { transferChanges, transferPayload, type TransferFields, type TransferValues } from "./transfer-form";
import { createdSlots, repeatBody, type RepeatFields } from "./recurrence-form";
import { scheduleBody, scopeBody, type Scope } from "./recurrence-scope";

/** The writes of the operation dialog: each answers the stored item (and the occurrences it created) or an error code, never throws ("network" when unreachable). */
type Saved<T> = ({ code: string } | T) & { occurrenceCount?: number };

const rule = (repeating: boolean, repeatFields: RepeatFields, estimated: boolean) => (repeating ? repeatBody(repeatFields, estimated) : null);

/** Creates the operation, or edits it with `scope` (an occurrence); a rule turns it into the first occurrence of a recurrence. */
export async function writeOperation(p: {
  workspaceId: string;
  today: string;
  initial: OperationValues | undefined;
  fields: OperationFields;
  scope: Scope | null;
  repeating: boolean;
  repeatFields: RepeatFields;
}): Promise<Saved<{ operation: OperationValues }>> {
  const { workspaceId, today, initial, fields, scope, repeatFields } = p;
  const repeat = rule(p.repeating, repeatFields, fields.estimated);
  try {
    let out: Awaited<ReturnType<typeof createOperation>> = initial
      ? await updateOperation(workspaceId, initial.id, scopeBody(operationPayload(fields, { categoryId: initial.categoryId, subcategoryId: initial.subcategoryId, payeeId: initial.payeeId, description: initial.description, estimated: initial.estimated }), scope, today))
      : await createOperation(workspaceId, repeat ? { ...operationPayload(fields), repeat } : operationPayload(fields));
    if (repeat && initial && !("code" in out)) {
      const made = await repeatOperation(workspaceId, initial.id, repeat);
      if ("code" in made) return made;
      return { ...out, occurrenceCount: made.occurrenceCount };
    }
    if (repeat && !("code" in out)) return { ...out, occurrenceCount: createdSlots(repeatFields, fields.date, today).length };
    return out;
  } catch {
    return { code: "network" };
  }
}

/**
 * Creates the transfer, or edits it with `scope`; null when nothing changed and no rule is asked (nothing to write).
 * `operationId` is the operation of the occurrence the dialog was opened on.
 */
export async function writeTransfer(p: {
  workspaceId: string;
  today: string;
  initial: TransferValues | undefined;
  operationId: string | null;
  fields: TransferFields;
  scope: Scope | null;
  repeating: boolean;
  repeatFields: RepeatFields;
}): Promise<Saved<{ transfer: StoredTransfer }> | null> {
  const { workspaceId, today, initial, fields, scope, repeatFields } = p;
  const changes = initial ? transferChanges(fields, initial) : null;
  const repeat = rule(p.repeating, repeatFields, fields.estimated);
  if (changes && Object.keys(changes).length === 0 && !repeat) return null;
  try {
    if (!initial) {
      const out = await createTransfer(workspaceId, repeat ? { ...transferPayload(fields), repeat } : transferPayload(fields));
      return repeat && !("code" in out) ? { ...out, occurrenceCount: createdSlots(repeatFields, fields.date, today).length } : out;
    }
    const out: Awaited<ReturnType<typeof createTransfer>> =
      Object.keys(changes!).length > 0
        ? await updateTransfer(workspaceId, initial.id, scope ? scopeBody(changes!, scope, today) : changes!)
        : { transfer: { ...initial, sourceOperationId: p.operationId ?? "", targetOperationId: "" } };
    if (repeat && !("code" in out)) {
      const made = await repeatTransfer(workspaceId, initial.id, repeat);
      if ("code" in made) return made;
      return { ...out, occurrenceCount: made.occurrenceCount };
    }
    return out;
  } catch {
    return { code: "network" };
  }
}

/** The rule editor's save: the content, the rule and the default of the upcoming occurrences, in one write on the Schedule. */
export async function writeRule(p: {
  workspaceId: string;
  today: string;
  schedule: ScheduleValues;
  content: object;
  repeatFields: RepeatFields;
  estimated: boolean;
  date: string;
  upcomingFrom: string;
}): Promise<Awaited<ReturnType<typeof updateSchedule>>> {
  try {
    return await updateSchedule(p.workspaceId, p.schedule.id, scheduleBody(p.content, p.repeatFields, p.estimated, p.date === p.upcomingFrom ? undefined : p.date, p.today));
  } catch {
    return { code: "network" };
  }
}

/** The deletion of a transfer that is not an occurrence: null on success (or when it is already gone), else the error code. */
export async function removeTransferWrite(workspaceId: string, id: string): Promise<string | null> {
  try {
    const code = await deleteTransfer(workspaceId, id);
    return code && code !== "transfer_not_found" ? code : null;
  } catch {
    return "network";
  }
}

/** The deletion of an occurrence of a recurring transfer with a scope: how many went, or the error code. */
export async function removeTransferScopedWrite(workspaceId: string, id: string, scope: Scope, today: string): Promise<{ deleted: number } | { code: string }> {
  try {
    const out = await deleteTransferOccurrence(workspaceId, id, scope, today);
    if ("code" in out) return out.code === "transfer_not_found" ? { deleted: 1 } : out;
    return { deleted: out.deleted };
  } catch {
    return { code: "network" };
  }
}
