/** What a failed reading of the list means: a 403 says the list is not offered here. */
export const listFailure = (status: number): "absent" | "error" => (status === 403 ? "absent" : "error");

export type DeviceShape =
  | { kind: "both"; browser: string; os: string }
  | { kind: "browser"; browser: string }
  | { kind: "os"; os: string }
  | { kind: "none" };

export function deviceShape({ browser, os }: { browser: string | null; os: string | null }): DeviceShape {
  if (browser && os) return { kind: "both", browser, os };
  if (browser) return { kind: "browser", browser };
  return os ? { kind: "os", os } : { kind: "none" };
}

/** The row whose button takes the focus when the row `id` goes; null when no other one has a button. */
export function rowAfter(rows: { id: string; current: boolean }[], id: string): string | null {
  const closable = rows.filter((row) => !row.current);
  const at = closable.findIndex((row) => row.id === id);
  return (closable[at + 1] ?? closable[at - 1])?.id ?? null;
}
