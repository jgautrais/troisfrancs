import { expect, test } from "bun:test";
import en from "../../../messages/en.json";
import { errorKey } from "./api";

test("server error codes map to a message of the catalog", () => {
  expect(errorKey(403, { error: "invalid_token" })).toBe("error_invalid_token");
  expect(errorKey(401, { code: "INVALID_EMAIL_OR_PASSWORD" })).toBe("error_invalid_credentials");
  expect(errorKey(429, null)).toBe("error_too_many_attempts");
  expect(errorKey(500, null)).toBe("error_generic");
  for (const key of ["error_invalid_token", "error_invalid_password", "error_too_many_attempts"]) {
    expect(key in en).toBe(true);
  }
});
