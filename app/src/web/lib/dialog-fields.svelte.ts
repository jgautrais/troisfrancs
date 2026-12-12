import type { Filing } from "./category-manage";
import type { OperationFields } from "./operation-form";
import type { RuleEditorValues } from "./rule-editor";
import type { TransferFields } from "./transfer-form";

/** The fields of the form, shared by the transaction and the transfer (the switch is a view of one form). */
export interface FieldsSnapshot {
  date: string;
  description: string;
  account: string;
  amount: number | null;
  filing: Filing;
  payeeId: string | null;
  estimated: boolean;
  source: string;
  target: string;
}

export class DialogFields {
  date = $state("");
  description = $state("");
  account = $state("");
  amount = $state<number | null>(null);
  cleared = $state(false);
  estimated = $state(false);
  filing = $state<Filing>({ categoryId: null, subcategoryId: null });
  payeeId = $state<string | null>(null);
  source = $state("");
  target = $state("");

  constructor(operation: OperationFields, transfer: TransferFields) {
    this.date = operation.date;
    this.description = operation.description;
    this.account = operation.accountId;
    this.amount = operation.amount;
    this.cleared = operation.cleared;
    this.estimated = operation.estimated;
    this.filing = operation.filing;
    this.payeeId = operation.payeeId;
    this.source = transfer.sourceId;
    this.target = transfer.targetId;
  }

  operation(): OperationFields {
    return { date: this.date, description: this.description, accountId: this.account, amount: this.amount, negative: false, cleared: this.cleared, estimated: this.estimated, filing: this.filing, payeeId: this.payeeId };
  }

  transfer(): TransferFields {
    return { date: this.date, description: this.description, sourceId: this.source, targetId: this.target, amount: this.amount, cleared: this.cleared, estimated: this.estimated };
  }

  /** What the rule editor replaces: kept to put the occurrence back. */
  snapshot(): FieldsSnapshot {
    const { date, description, account, amount, filing, payeeId, estimated, source, target } = this;
    return { date, description, account, amount, filing, payeeId, estimated, source, target };
  }

  restore(s: FieldsSnapshot) {
    ({ date: this.date, description: this.description, account: this.account, amount: this.amount, filing: this.filing, payeeId: this.payeeId, estimated: this.estimated, source: this.source, target: this.target } = s);
  }

  /** The rule editor shows the Schedule: its content, not pointed; the accounts of a transfer only for a transfer. */
  loadRule(v: RuleEditorValues, asTransfer: boolean) {
    ({ date: this.date, description: this.description, account: this.account, amount: this.amount, filing: this.filing, payeeId: this.payeeId, estimated: this.estimated } = v);
    if (asTransfer) ({ source: this.source, target: this.target } = v);
    this.cleared = false;
  }
}
