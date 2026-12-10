/**
 * Pointing an estimated operation (DESIGN.md, "Pointing an estimated operation"): it does not point at once, it asks
 * for the real amount first. These are the pure rules of that step; the dialog and the pages call them.
 */

/** Whether ticking the pointing box of `row` opens the confirmation: only an estimated row being pointed. */
export const needsAmountConfirmation = (row: { estimated?: boolean }, next: boolean): boolean => next && row.estimated === true;

/**
 * The amount the confirmation shows and edits: signed for an operation, absolute for a transfer (a transfer has no
 * sign, and its row carries the signed amount of one of its sides).
 */
export const confirmationAmount = (rowAmount: number, transfer: boolean): number => (transfer ? Math.abs(rowAmount) : rowAmount);

/**
 * The body of the pointing that confirms: it clears the item and sends the amount only when the person changed it
 * (an unchanged amount stays as stored, so the server sees a plain pointing).
 */
export function confirmationBody(current: number, entered: number): { cleared: true; amount?: number } {
  return entered === current ? { cleared: true } : { cleared: true, amount: entered };
}

/** The amount typed in the confirmation is refused when empty or zero (the same rule as the operation form). */
export const confirmationAmountValid = (entered: number | null): entered is number => entered !== null && entered !== 0;
