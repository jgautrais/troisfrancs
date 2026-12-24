import { describe, expect, test } from "bun:test";
import { loginAddress, oidcReturn, signInTarget } from "./session-address";

describe("the addresses around a sign-in", () => {
  test("a page left is kept in the address of the sign-in page", () => {
    expect(loginAddress({ pathname: "/w/abc/operations", search: "?cleared=no&sort=amount", hash: "" })).toBe(
      "/login?next=%2Fw%2Fabc%2Foperations%3Fcleared%3Dno%26sort%3Damount",
    );
    expect(loginAddress({ pathname: "/", search: "", hash: "" })).toBe("/login");
    expect(loginAddress({ pathname: "/login", search: "", hash: "" })).toBe("/login");
  });

  test("signing in goes back to a path of the app, else home", () => {
    expect(signInTarget("?next=%2Fsettings%2Fsecurity")).toBe("/settings/security");
    expect(signInTarget("?next=%2Fw%2Fa%3Fx%3D1&error=signup_disabled")).toBe("/w/a?x=1");
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "/api/me"]) {
      expect(signInTarget(`?next=${encodeURIComponent(next)}`)).toBe("/");
    }
    expect(signInTarget("")).toBe("/");
  });

  test("the identity provider comes back to the same page, and keeps it when it fails", () => {
    expect(oidcReturn("")).toEqual({ callbackURL: "/", errorCallbackURL: "/login" });
    expect(oidcReturn("?next=%2Fw%2Fa%3Fx%3D1")).toEqual({ callbackURL: "/w/a?x=1", errorCallbackURL: "/login?next=%2Fw%2Fa%3Fx%3D1" });
    expect(oidcReturn("?next=%2F%2Fevil.example")).toEqual({ callbackURL: "/", errorCallbackURL: "/login" });
    // Better Auth refuses an encoded separator in the path of a callback.
    expect(oidcReturn("?next=%2Fw%2Fa%252Fb").callbackURL).toBe("/");
  });
});
