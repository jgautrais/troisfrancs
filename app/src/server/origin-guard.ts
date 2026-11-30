import type { MiddlewareHandler } from "hono";

/** The router ignores a trailing slash and the case: compare paths the same way. */
export const normalizePath = (path: string) => path.toLowerCase().replace(/\/+$/, "");

/** `/api/auth` and below: Better Auth checks the origin of its own requests. */
export const isAuthPath = (path: string) => /^\/api\/auth(\/|$)/.test(normalizePath(path));

/**
 * Protection against forged requests, for every route that changes data and is authenticated by cookie.
 * The session cookie rides on any request a page of another site makes (a form can send `text/plain` with it):
 * a request other than GET/HEAD must come from the app itself (`Origin` is the one of `baseUrl`) and be JSON (or have no body type).
 */
export function originGuard(baseUrl: string): MiddlewareHandler {
  const appOrigin = new URL(baseUrl).origin;
  return async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") return next();
    if (c.req.header("origin") !== appOrigin) return c.json({ error: "forbidden_origin" }, 403);
    const type = c.req.header("content-type");
    if (type && !/^application\/json\s*(;|$)/i.test(type)) return c.json({ error: "unsupported_media_type" }, 415);
    return next();
  };
}
