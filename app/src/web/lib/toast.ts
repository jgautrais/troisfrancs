/** A toast: one at a time, replaced by the next (DESIGN.md, "Toasts"). */
export interface ToastData {
  /** Changes with every toast, so a new one restarts the timer even with the same text. */
  id: number;
  message: string;
  /** An action button (the undo of a deletion); absent for a plain confirmation. */
  action?: { label: string; run: () => void };
  /** Milliseconds before it goes away on its own. */
  duration: number;
}

export const UNDO_MS = 8000;
export const PLAIN_MS = 3500;

let counter = 0;

export const plainToast = (message: string): ToastData => ({ id: ++counter, message, duration: PLAIN_MS });

export const undoToast = (message: string, label: string, run: () => void): ToastData => ({
  id: ++counter,
  message,
  action: { label, run },
  duration: UNDO_MS,
});
