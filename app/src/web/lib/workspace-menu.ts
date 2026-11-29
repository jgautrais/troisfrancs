import type { WorkspaceSummary } from "./api";

const collator = new Intl.Collator("en", { sensitivity: "base" });

/** The menu order: alphabetical, case and accents ignored. */
export function sortWorkspaces(workspaces: WorkspaceSummary[]): WorkspaceSummary[] {
  return [...workspaces].sort((a, b) => collator.compare(a.name, b.name));
}

/** The CSS colour of a swatch key, always through the design tokens. */
export const swatchColor = (key: string) => `var(--swatch-${key})`;

/** The menu entry a key moves to (arrows wrap around, Home and End jump); `current` is -1 when none has focus. */
export function nextIndex(current: number, key: string, length: number): number {
  if (length === 0) return -1;
  switch (key) {
    case "ArrowDown":
      return (current + 1) % length;
    case "ArrowUp":
      return current <= 0 ? length - 1 : current - 1;
    case "Home":
      return 0;
    case "End":
      return length - 1;
    default:
      return current;
  }
}
