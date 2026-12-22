/** The words of the "Type" column of the "Données" table, one per kind of node, for both forms of the Flow chart. Not unit-tested: it reads the translations. */
import { m } from "../paraglide/messages";
import type { NodeTypeKey } from "./flow-format";

export const nodeTypeTexts = (): Record<NodeTypeKey, string> => ({
  income: m.flow_type_income(),
  available: m.flow_type_available(),
  expense: m.flow_type_expense(),
  subcategory: m.flow_type_subcategory(),
  "transfer-in": m.flow_type_transfer_in(),
  "transfer-out": m.flow_type_transfer_out(),
  gap: m.flow_type_gap(),
  others: m.flow_type_others(),
});
