import { expect, test } from "bun:test";
import { versionLabel } from "./version-label";

test("a release number gets a v, anything else is written as it is", () => {
  expect(versionLabel("0.9.2")).toBe("v0.9.2");
  expect(versionLabel("0.10.0-rc.1")).toBe("v0.10.0-rc.1");
  expect(versionLabel("dev")).toBe("dev");
});
