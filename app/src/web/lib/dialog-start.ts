import { newOperationFields, operationFields, type OperationFields, type OperationValues } from "./operation-form";
import { newTransferFields, transferFields, type TransferFields, type TransferValues } from "./transfer-form";

/**
 * The values the dialog opens with: those of the item edited, else a new one (a new item starts on the account of
 * the page); an existing transfer also gives its shared fields to the operation form, the switch is a view of one form.
 */
export function dialogStart(p: { operation?: OperationValues; transfer?: TransferValues; today: string; accountId: string; transferSourceId: string }): { operation: OperationFields; transfer: TransferFields } {
  const transfer = p.transfer ? transferFields(p.transfer) : newTransferFields(p.today, p.transferSourceId);
  if (p.operation) return { operation: operationFields(p.operation), transfer };
  const fresh = newOperationFields(p.today, p.accountId);
  if (!p.transfer) return { operation: fresh, transfer };
  const { date, description, amount, cleared, estimated } = transfer;
  return { operation: { ...fresh, date, description, amount, negative: false, cleared, estimated }, transfer };
}
