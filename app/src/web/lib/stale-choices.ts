import { fetchCategories } from "./categories-api";
import { NOT_FILED, type CategoryNode, type Filing } from "./category-manage";
import { reconcileFiling } from "./category-picker";
import type { Drop } from "./dialog-errors";
import { applyPayee, type FilledForm } from "./payee-default";
import { fetchPayees, type Payee } from "./payees-api";

/** The choices of the form that the server may report gone: the form clears them and reloads the lists the selectors draw from. */
export interface ChoiceHolder extends FilledForm {
  payeeId: string | null;
}

export class StaleChoices {
  constructor(
    private workspaceId: string,
    private fields: ChoiceHolder,
    private setCategories: (tree: CategoryNode[]) => void,
    private setPayees: (payees: Payee[]) => void,
  ) {}

  async loadCategories() {
    const tree = (await fetchCategories(this.workspaceId).catch(() => null))?.categories ?? null;
    if (tree) this.setCategories(tree);
    return tree;
  }

  /** The server says a level of the choice is gone: drop it, reload the tree, keep every other field. */
  private async dropGoneLevel(code: string) {
    const f = this.fields;
    f.filing = code === "category_gone" ? NOT_FILED : { categoryId: f.filing.categoryId, subcategoryId: null };
    const tree = await this.loadCategories();
    if (tree) f.filing = reconcileFiling(f.filing, tree);
  }

  /** The payee goes: what it had filled goes with it. */
  private dropPayeeChoice() {
    this.fields.payeeId = null;
    applyPayee(this.fields, null, null);
  }

  /** The server says the payee is gone, or may be (an operation with neither description nor payee): reload the list, clear the choice if it is gone. */
  private async dropGonePayee(onlyIfGone: boolean) {
    const f = this.fields;
    if (onlyIfGone && !f.payeeId) return;
    if (!onlyIfGone) this.dropPayeeChoice();
    const fresh = await fetchPayees(this.workspaceId).catch(() => null);
    if (!fresh) return;
    this.setPayees(fresh);
    if (onlyIfGone && !fresh.some((p) => p.id === f.payeeId)) this.dropPayeeChoice();
  }

  /** Does the reloads a failure asks for, in order. */
  async drop(drops: Drop[], code: string) {
    for (const drop of drops) {
      if (drop === "level") await this.dropGoneLevel(code);
      else await this.dropGonePayee(drop === "payee-if-gone");
    }
  }
}
