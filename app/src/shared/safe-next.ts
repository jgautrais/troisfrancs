/** Pages a sign-in never returns to. */
const REFUSED = ["/api", "/login", "/signup", "/setup"];
const BASE = "http://internal.invalid";
const UNSAFE = /[\\\x00-\x1f\x7f]/;

/**
 * The address to go back to after signing in: a path inside the app (with its query and fragment), or null for
 * anything else (another site, `//host`, `/\host`, control characters, the API and the sign-in pages).
 */
export function safeNext(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || UNSAFE.test(value)) return null;
  let url: URL;
  let path: string;
  try {
    url = new URL(value, BASE);
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  // Checked again once resolved: dot segments and escapes can rebuild what the text did not show.
  if (url.origin !== BASE || url.pathname.startsWith("//") || path.startsWith("//") || UNSAFE.test(path)) return null;
  const compared = path.toLowerCase().replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  if (REFUSED.some((page) => compared === page || compared.startsWith(`${page}/`))) return null;
  return url.pathname + url.search + url.hash;
}
