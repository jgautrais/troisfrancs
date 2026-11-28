import { expect, test } from "bun:test";
import en from "../../../messages/en.json";
import fr from "../../../messages/fr.json";
import { callbackErrorKey, errorKey } from "./api";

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
