import type { MiddlewareHandler } from "hono";
import { normalizePath } from "./origin-guard";

/**
 * A page loads nothing from elsewhere and cannot be framed. Inline styles are needed by the charts and by the
 * components; scripts are the files of the application only.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const isData = (path: string) => path === "/api" || path.startsWith("/api/");

/**
 * The headers of every answer. No `Strict-Transport-Security`: the app may be served in plain HTTP behind a proxy,
 * which is the one to send it.
 */
export function securityHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "same-origin");
    c.header("content-security-policy", CONTENT_SECURITY_POLICY);
    if (!isData(c.req.path)) return;
    // Amounts and names: neither the browser nor a proxy keeps a copy.
    c.header("cache-control", "no-store");
    if (c.req.method === "POST" && c.res.ok && normalizePath(c.req.path) === "/api/auth/sign-out") {
      c.header("clear-site-data", '"cache"');
    }
  };
}
