import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import en from "../../../messages/en.json";
import fr from "../../../messages/fr.json";
import { apiFetch, callbackErrorKey, createAccount, deleteAccount, errorKey, fetchAccountList, fetchAccounts, updateAccount } from "./api";

test("server error codes map to a message of the catalog", () => {
  expect(errorKey(403, { error: "invalid_token" })).toBe("error_invalid_token");
  expect(errorKey(401, { code: "INVALID_EMAIL_OR_PASSWORD" })).toBe("error_invalid_credentials");
  expect(errorKey(400, { code: "INVALID_PASSWORD" })).toBe("error_wrong_password");
  expect(errorKey(400, { code: "PASSWORD_TOO_SHORT" })).toBe("error_invalid_password");
  expect(errorKey(429, null)).toBe("error_too_many_attempts");
  expect(errorKey(403, { error: "signup_closed" })).toBe("error_signup_closed");
  expect(errorKey(403, { error: "password_login_disabled" })).toBe("error_password_login_disabled");
  expect(errorKey(422, { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" })).toBe("error_email_taken");
  expect(errorKey(500, null)).toBe("error_generic");
  for (const key of ["error_invalid_token", "error_invalid_password", "error_too_many_attempts", "error_signup_closed", "error_password_login_disabled", "error_email_taken"]) {
    expect(key in en).toBe(true);
  }
});

test("errors returned to the sign-in page by the identity provider map to a message of both catalogs", () => {
  expect(callbackErrorKey("signup_disabled")).toBe("error_oidc_signup_closed");
  expect(callbackErrorKey("account_not_linked")).toBe("error_oidc_not_linked");
  expect(callbackErrorKey("whatever")).toBe("error_generic");
  expect(callbackErrorKey(null)).toBeNull();
  for (const key of ["error_oidc_signup_closed", "error_oidc_not_linked", "login_oidc_submit"]) {
    expect(key in en).toBe(true);
    expect(key in fr).toBe(true);
  }
});

describe("a network failure is an error value, never an exception", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = (() => Promise.reject(new TypeError("network down"))) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("reads give null", async () => {
    expect(await fetchAccounts("w")).toBeNull();
    expect(await fetchAccountList("w")).toBeNull();
  });
  test("writes give an error code that maps to the generic message", async () => {
    const body = { name: "A", color: "blue", currency: "EUR", openingBalance: 0 };
    expect(await createAccount("w", body)).toEqual({ code: "network" });
    expect(await updateAccount("w", "a", body)).toEqual({ code: "network" });
    expect(await deleteAccount("w", "a", "A")).toBe("network");
  });
});

describe("the account list asks for the balances of the browser's day", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("today is sent, totals are passed through", async () => {
    let url = "";
    globalThis.fetch = ((input: string) => {
      url = input;
      return Promise.resolve(new Response(JSON.stringify({ accounts: [], totals: [{ currency: "EUR", balance: 5 }], lastCurrency: null })));
    }) as unknown as typeof fetch;
    const list = await fetchAccountList("w 1");
    expect(url).toMatch(/^\/api\/workspaces\/w%201\/accounts\?today=\d{4}-\d{2}-\d{2}$/);
    expect(list?.totals).toEqual([{ currency: "EUR", balance: 5 }]);
    await fetchAccountList("w", "2026-06-15", "2026-06-30", "2026-06-01");
    expect(url).toBe("/api/workspaces/w/accounts?today=2026-06-15&until=2026-06-30&from=2026-06-01");
    // The period of the net needs its upper bound.
    await fetchAccountList("w", "2026-06-15", undefined, "2026-06-01");
    expect(url).toBe("/api/workspaces/w/accounts?today=2026-06-15");
  });
});

test("an answer is read to its end even when the caller ignores it, and stays readable", async () => {
  const realFetch = globalThis.fetch;
  // The data answers are not cacheable: a browser keeps such a request open until its body has been read.
  let pulls = 0;
  let drained = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (pulls++ === 0) return controller.enqueue(new TextEncoder().encode('{"ok":true}'));
        drained = true;
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  globalThis.fetch = (() => Promise.resolve(new Response(body))) as unknown as typeof fetch;
  try {
    const res = await apiFetch("/api/workspaces/x/last-used", { method: "POST" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(drained).toBe(true);
    expect(await res.json()).toEqual({ ok: true });
  } finally {
    globalThis.fetch = realFetch;
  }
});
