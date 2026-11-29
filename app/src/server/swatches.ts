/** Swatch keys in palette order (`--swatch-*` in the design tokens). A workspace stores one of these, never a colour value. */
export const SWATCHES = ["blue", "teal", "ochre", "plum", "violet", "olive", "brick", "slate"] as const;

export type Swatch = (typeof SWATCHES)[number];

export const DEFAULT_SWATCH: Swatch = "blue";

export function isSwatch(value: unknown): value is Swatch {
  return typeof value === "string" && (SWATCHES as readonly string[]).includes(value);
}
