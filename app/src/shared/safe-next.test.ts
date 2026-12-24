import { expect, test } from "bun:test";
import { safeNext } from "./safe-next";

test("an internal path is kept with its query and fragment", () => {
  for (const path of ["/", "/w/abc123", "/w/abc123/accounts?a=1&b=%20x", "/settings/security#sessions", "/loginx", "/w/api"]) {
    expect(safeNext(path)).toBe(path);
  }
});

test("another site is refused, however it is written", () => {
  for (const value of [
    "https://evil.example", "HTTP://evil.example", "javascript:alert(1)", "evil.example", "//evil.example", "///evil.example",
    "/\\evil.example", "\\\\evil.example", "/w\\..\\..\\evil", "/%2F%2Fevil.example", "/%2fevil.example", "/%5Cevil.example",
    "/.//evil.example", "/..//evil.example", "/%2e%2e//evil.example", " /w", "/\t/evil.example", "/\n/evil.example",
    "/w\r\nSet-Cookie: a=b", "/w\u0000", "/%0d%0aevil", "/%00", "/%", "/%E9",
  ]) {
    expect([value, safeNext(value)]).toEqual([value, null]);
  }
});

test("the API and the sign-in pages are refused, however they are written", () => {
  for (const value of [
    "/api", "/api/me", "/API/me", "/%61pi/me", "/w/../api/me", "/w/%2e%2e/api/me", "/x%2F..%2F..%2Fapi", "//api",
    "/login", "/LOGIN/", "/%6Cogin?next=/w", "/signup", "/setup", "/setup/",
  ]) {
    const out = safeNext(value);
    // An escaped slash stays escaped: the address is then one unknown page of the app, not the API.
    if (value === "/x%2F..%2F..%2Fapi") expect(out).toBe(value);
    else expect([value, out]).toEqual([value, null]);
  }
});

test("a resolved path is returned in its canonical form", () => {
  expect(safeNext("/w/a/../b")).toBe("/w/b");
  expect(safeNext("/w/é")).toBe("/w/%C3%A9");
});

test("anything but a string is refused", () => {
  for (const value of [undefined, null, "", 1, ["/w"], {}]) expect(safeNext(value)).toBeNull();
});
