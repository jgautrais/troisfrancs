import { expect, test } from "bun:test";
import { deviceShape, listFailure, rowAfter } from "./open-sessions";

test("a refused list is not offered, any other failure is an error", () => {
  expect(listFailure(403)).toBe("absent");
  for (const status of [0, 404, 500, 502]) expect(listFailure(status)).toBe("error");
});

test("a device is told with what is known of it", () => {
  expect(deviceShape({ browser: "Firefox", os: "macOS" })).toEqual({ kind: "both", browser: "Firefox", os: "macOS" });
  expect(deviceShape({ browser: "Firefox", os: null })).toEqual({ kind: "browser", browser: "Firefox" });
  expect(deviceShape({ browser: null, os: "Linux" })).toEqual({ kind: "os", os: "Linux" });
  expect(deviceShape({ browser: null, os: null })).toEqual({ kind: "none" });
});

test("when a row goes, the focus goes to the next one that can be closed, else the previous one", () => {
  const rows = [{ id: "here", current: true }, { id: "b", current: false }, { id: "c", current: false }, { id: "d", current: false }];
  expect(rowAfter(rows, "b")).toBe("c");
  expect(rowAfter(rows, "d")).toBe("c");
  expect(rowAfter(rows.slice(0, 2), "b")).toBeNull();
});
