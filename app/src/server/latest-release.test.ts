import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { createLatestRelease, installedReleaseUrl, newerRelease, parseUpdateCheck, RELEASES_URL, startUpdateCheck, type LatestReleaseOptions } from "./latest-release";
import { createTestDatabase } from "./test-db";

const HOUR = 60 * 60 * 1000;
const tag = (version: string) => `${RELEASES_URL}/tag/v${version}`;
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A fake GitHub and clock: `reply` is what the next request gets, `calls` what was sent. */
function fake(first: () => Promise<Response> | Response = () => answer({ tag_name: "v0.9.3" })) {
  const state = { time: 1_000_000, reply: first, calls: [] as { url: string; init: RequestInit }[], lines: [] as string[] };
  const options: LatestReleaseOptions = {
    fetch: async (url, init) => {
      state.calls.push({ url, init });
      return state.reply();
    },
    now: () => state.time,
    log: (line) => state.lines.push(line),
  };
  return { state, options };
}

async function checked(options: LatestReleaseOptions) {
  const checker = createLatestRelease(options);
  checker.latest();
  await checker.settled();
  return checker;
}

describe("comparing the installed version with the latest release", () => {
  test("a newer release is given with its page", () => {
    expect(newerRelease("0.9.2", "0.9.3")).toEqual({ version: "0.9.3", url: tag("0.9.3") });
  });

  test("an equal or older release is not news", () => {
    expect(newerRelease("0.9.3", "0.9.3")).toBeNull();
    expect(newerRelease("0.10.0", "0.9.9")).toBeNull();
  });

  test("versions compare as numbers", () => {
    expect(newerRelease("0.9.9", "0.10.0")?.version).toBe("0.10.0");
  });

  test("an installed pre-release is older than its final release", () => {
    expect(newerRelease("0.10.0-rc.1", "0.10.0")?.version).toBe("0.10.0");
    expect(newerRelease("0.10.0-rc.1", "0.9.2")).toBeNull();
  });

  test("a version that is not a release has no page and no news", () => {
    expect(installedReleaseUrl("dev", "0.9.3")).toBeNull();
    expect(newerRelease("dev", "0.9.3")).toBeNull();
  });

  test("the installed version links to its page, or to the list when it is ahead of the latest release", () => {
    expect(installedReleaseUrl("0.9.2", null)).toBe(tag("0.9.2"));
    expect(installedReleaseUrl("0.9.2", "0.9.3")).toBe(tag("0.9.2"));
    expect(installedReleaseUrl("0.9.3", "0.9.3")).toBe(tag("0.9.3"));
    expect(installedReleaseUrl("0.9.4", "0.9.3")).toBe(RELEASES_URL);
  });
});

describe("asking for the latest release", () => {
  test("the request says nothing about the instance", async () => {
    const { state, options } = fake();
    await checked(options);
    expect(state.calls[0]!.url).toBe("https://api.github.com/repos/jgautrais/troisfrancs/releases/latest");
    expect(Object.values(state.calls[0]!.init.headers as Record<string, string>)).toEqual(["application/vnd.github+json"]);
    expect(state.calls[0]!.init.body).toBeUndefined();
  });

  test("the first call does not wait, and one request runs at a time", async () => {
    let release!: (res: Response) => void;
    const { state, options } = fake(() => new Promise<Response>((resolve) => (release = resolve)));
    const checker = createLatestRelease(options);
    expect(checker.latest()).toBeNull();
    expect(checker.latest()).toBeNull();
    expect(state.calls).toHaveLength(1);
    release(answer({ tag_name: "v0.9.3" }));
    await checker.settled();
    expect(checker.latest()).toBe("0.9.3");
  });

  test("the answer is kept 6 hours, then served stale while it is refreshed", async () => {
    const { state, options } = fake();
    const checker = await checked(options);
    state.reply = () => answer({ tag_name: "v0.9.4" });
    state.time += 6 * HOUR - 1;
    expect(checker.latest()).toBe("0.9.3");
    expect(state.calls).toHaveLength(1);
    state.time += 1;
    expect(checker.latest()).toBe("0.9.3");
    await checker.settled();
    expect(checker.latest()).toBe("0.9.4");
    expect(state.calls).toHaveLength(2);
  });

  const failures: [string, () => Promise<Response> | Response, string][] = [
    ["an HTTP error", () => answer({}, 500), "HTTP 500"],
    ["a rate limit", () => answer({ message: "rate limit" }, 403), "HTTP 403"],
    ["a network error", () => Promise.reject(new Error("unreachable")), "unreachable"],
    ["a tag that is not vX.Y.Z", () => answer({ tag_name: "v0.9.4-rc.1" }), "no usable release"],
    ["a tag without v", () => answer({ tag_name: "0.9.4" }), "no usable release"],
    ["a tag with something after it", () => answer({ tag_name: "v0.9.4/../.." }), "no usable release"],
    ["a draft", () => answer({ tag_name: "v0.9.4", draft: true }), "no usable release"],
    ["a pre-release", () => answer({ tag_name: "v0.9.4", prerelease: true }), "no usable release"],
    ["a body that is not JSON", () => new Response("<html>"), "Update check failed"],
  ];
  for (const [name, reply, cause] of failures) {
    test(`${name} keeps the last known release and waits an hour`, async () => {
      const { state, options } = fake();
      const checker = await checked(options);
      state.reply = reply;
      state.time += 6 * HOUR;
      checker.latest();
      await checker.settled();
      expect(checker.latest()).toBe("0.9.3");
      expect(state.lines).toHaveLength(1);
      expect(state.lines[0]).toContain(cause);
      state.time += HOUR - 1;
      checker.latest();
      expect(state.calls).toHaveLength(2);
      state.time += 1;
      checker.latest();
      expect(state.calls).toHaveLength(3);
      await checker.settled();
    });
  }

  test("a request that never answers is abandoned", async () => {
    const { state, options } = fake();
    options.fetch = (_url, init) => new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
    const checker = await checked({ ...options, timeoutMs: 20 });
    expect(checker.latest()).toBeNull();
    expect(state.lines[0]).toMatch(/timed out/i);
  });
});

describe("turning the check on and off", () => {
  test("UPDATE_CHECK is on unless it says false", () => {
    expect(parseUpdateCheck({})).toBe(true);
    expect(parseUpdateCheck({ UPDATE_CHECK: "" })).toBe(true);
    expect(parseUpdateCheck({ UPDATE_CHECK: " FALSE " })).toBe(false);
  });

  test("a release is checked at start", () => {
    const { state, options } = fake();
    startUpdateCheck({}, "0.9.2", options);
    expect(state.calls).toHaveLength(1);
  });

  test("switched off, or on a build that is not a release, nothing is asked", () => {
    const { state, options } = fake();
    expect(startUpdateCheck({ UPDATE_CHECK: "false" }, "0.9.2", options)).toBeUndefined();
    expect(startUpdateCheck({}, "dev", options)).toBeUndefined();
    expect(state.calls).toHaveLength(0);
  });
});

describe("the API", () => {
  const BASE_URL = "http://tf.test";
  const webRoot = mkdtempSync(join(tmpdir(), "web-"));
  writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");
  const admin = { name: "Ada", email: "ada@example.com", password: "correct horse battery" };
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => {
    for (const cleanup of cleanups) await cleanup();
  }, 60_000);

  const setup = (async () => {
    const testDb = await createTestDatabase();
    const database = createDb(testDb.url);
    await runMigrations(database);
    cleanups.push(async () => {
      await database.close();
      await testDb.drop();
    });
    const make = (version: string, latestRelease?: { latest(): string | null }) => {
      const app = createApp({ version, webRoot, database, latestRelease, baseUrl: BASE_URL, secret: "test-secret-test-secret-test-secret-0123", setupToken: "TESTTOKEN123" });
      return (path: string, init: RequestInit = {}) => app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
    };
    const request = make("0.9.2");
    const post = (path: string, body: unknown) => request(path, { method: "POST", headers: { "content-type": "application/json", origin: BASE_URL }, body: JSON.stringify(body) });
    expect((await post("/api/setup", { ...admin, token: "TESTTOKEN123" })).status).toBe(200);
    const signIn = await post("/api/auth/sign-in/email", { email: admin.email, password: admin.password });
    const cookie = signIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    return { make, headers: { cookie } };
  })();

  const knows = (version: string | null) => ({ latest: () => version });

  test("the public settings give the installed version and its page, never that it is outdated", async () => {
    const { make } = await setup;
    const config = async (latest: string | null) => (await make("0.9.2", knows(latest))("/api/config")).json();
    const outdated = await config("0.9.3");
    expect(outdated).toMatchObject({ version: "0.9.2", releaseUrl: tag("0.9.2") });
    expect(outdated).toEqual(await config("0.9.2"));
    expect(outdated).toEqual(await config(null));
    expect(JSON.stringify(outdated)).not.toContain("0.9.3");
    expect((await config("0.9.1")).releaseUrl).toBe(RELEASES_URL);
  });

  test("a newer release is refused without a session", async () => {
    const { make } = await setup;
    const res = await make("0.9.2", knows("0.9.3"))("/api/me/newer-release");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  test("a signed-in user is told about a newer release only", async () => {
    const { make, headers } = await setup;
    const newer = async (latest: string) => (await make("0.9.2", knows(latest))("/api/me/newer-release", { headers })).json();
    expect(await newer("0.9.3")).toEqual({ release: { version: "0.9.3", url: tag("0.9.3") } });
    expect(await newer("0.9.2")).toEqual({ release: null });
    expect(await newer("0.9.1")).toEqual({ release: null });
  });

  test("without a checker, or on a development build, nothing is asked and nothing is announced", async () => {
    const { make, headers } = await setup;
    expect(await (await make("0.9.2")("/api/me/newer-release", { headers })).json()).toEqual({ release: null });
    let asked = 0;
    const dev = make("dev", { latest: () => (asked++, "0.9.3") });
    expect(await (await dev("/api/config")).json()).toMatchObject({ version: "dev", releaseUrl: null });
    expect(await (await dev("/api/me/newer-release", { headers })).json()).toEqual({ release: null });
    expect(asked).toBe(0);
  });
});
