import { safeNext } from "../../shared/safe-next";

/** The sign-in page, told which page to come back to. */
export function loginAddress({ pathname, search, hash }: Pick<Location, "pathname" | "search" | "hash">): string {
  const back = safeNext(pathname + search + hash);
  return back && back !== "/" ? `/login?next=${encodeURIComponent(back)}` : "/login";
}

/** Where to go once signed in, from the query of the sign-in page. */
export const signInTarget = (query: string): string => safeNext(new URLSearchParams(query).get("next")) ?? "/";

/** The return addresses given to the identity provider flow, from the query of the sign-in page. */
export function oidcReturn(query: string): { callbackURL: string; errorCallbackURL: string } {
  const next = signInTarget(query);
  // Better Auth refuses an encoded separator in the path of a callback address.
  const callbackURL = /%2f|%5c/i.test(next.split(/[?#]/)[0]) ? "/" : next;
  return { callbackURL, errorCallbackURL: next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}` };
}
