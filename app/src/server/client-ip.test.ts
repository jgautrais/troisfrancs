import { expect, test } from "bun:test";
import { createClientIpResolver, DEFAULT_TRUSTED_PROXIES, parseTrustedProxies } from "./client-ip";

const resolve = createClientIpResolver(["10.0.0.0/8", "::1"]);

test("the connection address is used when it is not a trusted proxy", () => {
  expect(resolve("203.0.113.5", "1.2.3.4")).toBe("203.0.113.5");
});

test("a trusted proxy's forwarded chain is read from the right", () => {
  expect(resolve("10.0.0.2", "1.2.3.4")).toBe("1.2.3.4");
  expect(resolve("::ffff:10.0.0.2", "9.9.9.9, 1.2.3.4, 10.0.0.7")).toBe("1.2.3.4");
});

test("an unusable forwarded header falls back to the connection address", () => {
  expect(resolve("10.0.0.2", null)).toBe("10.0.0.2");
  expect(resolve("10.0.0.2", "not-an-ip")).toBe("10.0.0.2");
  expect(resolve(undefined, "1.2.3.4")).toBeUndefined();
});

test("by default only loopback and the Docker range are trusted, not other private networks", () => {
  const byDefault = createClientIpResolver(DEFAULT_TRUSTED_PROXIES);
  expect(byDefault("172.18.0.2", "1.2.3.4")).toBe("1.2.3.4");
  expect(byDefault("127.0.0.1", "1.2.3.4")).toBe("1.2.3.4");
  // A VPN client must not be able to pick its own address, nor share one with every other VPN client.
  expect(byDefault("10.8.0.5", "1.2.3.4")).toBe("10.8.0.5");
  expect(byDefault("192.168.1.20", "1.2.3.4")).toBe("192.168.1.20");
  expect(parseTrustedProxies(undefined)).toEqual(DEFAULT_TRUSTED_PROXIES);
});
