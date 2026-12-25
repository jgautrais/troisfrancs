import { describe, expect, test } from "bun:test";
import { SESSION_IDLE_MS, SESSION_MAX_MS, type SessionIdle, type SessionMax, type SessionStatus } from "../../shared/session-limits";
import { createSessionWatch, SESSION_STORAGE_KEY } from "./session-watch";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** A clock that only moves when told, running the timers due on the way. */
function fakeClock() {
  let now = 1_000_000_000_000;
  let next = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const delays: number[] = [];
  return {
    delays,
    now: () => now,
    schedule(run: () => void, ms: number) {
      const id = ++next;
      delays.push(ms);
      timers.set(id, { at: now + ms, run });
      return () => void timers.delete(id);
    },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].run();
        await settle();
      }
      now = end;
    },
    /** The computer sleeps: time passes, no timer runs. */
    sleep(ms: number) {
      now += ms;
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) };
}

/** The server side of one session: what it answers, and what it was asked. */
function fakeServer(clock: ReturnType<typeof fakeClock>, limits: { idle: SessionIdle; max: SessionMax } = { idle: "15m", max: "1d" }) {
  const server = {
    limits,
    createdAt: clock.now(),
    lastActivityAt: clock.now(),
    mode: "up" as "up" | "down" | "broken",
    revoked: false,
    calls: [] as { path: string; at: number; keepalive?: boolean }[],
    status(): SessionStatus {
      const { idle, max } = server.limits;
      return {
        idle,
        max,
        fixed: false,
        confirm: "password",
        idleLeftMs: idle === "never" ? null : Math.max(0, server.lastActivityAt + SESSION_IDLE_MS[idle] - clock.now()),
        maxLeftMs: Math.max(0, server.createdAt + SESSION_MAX_MS[max] - clock.now()),
      };
    },
    fetch: (async (path: string, init?: RequestInit) => {
      server.calls.push({ path, at: clock.now(), keepalive: init?.keepalive });
      if (server.mode === "down") throw new TypeError("network down");
      if (server.mode === "broken") return new Response("no", { status: 503 });
      const status = server.status();
      if (server.revoked || status.idleLeftMs === 0 || status.maxLeftMs === 0) return Response.json({ error: "unauthorized" }, { status: 401 });
      if (path === "/api/me/activity" && clock.now() - server.lastActivityAt >= MINUTE) server.lastActivityAt = clock.now();
      return Response.json(server.status());
    }) as typeof fetch,
    signals: () => server.calls.filter((c) => c.path === "/api/me/activity"),
    asks: () => server.calls.filter((c) => c.path === "/api/me/session"),
  };
  return server;
}

function page(clock: ReturnType<typeof fakeClock>, server: ReturnType<typeof fakeServer>, storage: () => Pick<Storage, "getItem" | "setItem">, userId = "ada") {
  const seen: string[] = [];
  const watch = createSessionWatch({
    userId,
    now: clock.now,
    schedule: clock.schedule,
    storage,
    fetch: server.fetch,
    hide: () => seen.push("hide"),
    show: () => seen.push("show"),
    leave: () => seen.push("leave"),
  });
  return { watch, seen };
}

function setup(limits?: { idle: SessionIdle; max: SessionMax }) {
  const clock = fakeClock();
  const server = fakeServer(clock, limits);
  const storage = fakeStorage();
  const open = (userId?: string) => {
    const opened = page(clock, server, () => storage, userId);
    opened.watch.start(server.status());
    return opened;
  };
  return { clock, server, storage, open };
}

describe("signals", () => {
  test("the first gesture is signalled at once, then at most once a minute, with a trailing one", async () => {
    const { clock, server, open } = setup();
    const { watch } = open();
    await clock.advance(2 * MINUTE);
    watch.gesture();
    await settle();
    expect(server.signals()).toHaveLength(1);
    expect(server.signals()[0].keepalive).toBe(true);

    for (let i = 0; i < 20; i++) {
      await clock.advance(SECOND);
      watch.gesture();
    }
    expect(server.signals()).toHaveLength(1);
    await clock.advance(MINUTE);
    expect(server.signals()).toHaveLength(2);
    expect(server.signals()[1].at - server.signals()[0].at).toBeGreaterThanOrEqual(MINUTE);
    // Nothing done since: nothing more is sent.
    await clock.advance(5 * MINUTE);
    expect(server.signals()).toHaveLength(2);
  });

  test("the several events of one action count once", async () => {
    const { clock, server, open } = setup();
    const { watch } = open();
    await clock.advance(2 * MINUTE);
    watch.gesture();
    watch.gesture();
    await clock.advance(5 * MINUTE);
    expect(server.signals()).toHaveLength(1);
  });

  test("a page being left while the server is asked stays hidden", async () => {
    const { clock, open } = setup();
    const { watch, seen } = open();
    clock.sleep(HOUR);
    watch.wake();
    watch.stop();
    await settle();
    expect(seen).toEqual(["hide"]);
  });

  test("a gesture the server did not record, too soon after the sign-in, is sent again", async () => {
    const { clock, server, open } = setup();
    const { watch } = open();
    await clock.advance(30 * SECOND);
    watch.gesture();
    await settle();
    await clock.advance(2 * MINUTE);
    expect(server.signals()).toHaveLength(2);
    expect(server.lastActivityAt).toBe(server.signals()[1].at);
  });

  test("a gesture waiting for its turn survives the load of the next page", async () => {
    const { clock, server, open } = setup();
    const first = open();
    await clock.advance(2 * MINUTE);
    first.watch.gesture();
    await settle();
    await clock.advance(5 * SECOND);
    first.watch.gesture();
    first.watch.stop();

    open();
    expect(server.signals()).toHaveLength(1);
    await clock.advance(MINUTE);
    expect(server.signals()).toHaveLength(2);
  });

  test("a gesture left long ago, by a page closed since, is not sent", async () => {
    const { clock, server, open } = setup({ idle: "1h", max: "1d" });
    const first = open();
    await clock.advance(2 * MINUTE);
    first.watch.gesture();
    await settle();
    first.watch.gesture();
    first.watch.stop();
    await clock.advance(30 * MINUTE);

    open();
    await clock.advance(5 * MINUTE);
    expect(server.signals()).toHaveLength(1);
  });

  test("a signal that did not reach the server is tried again", async () => {
    const { clock, server, open } = setup();
    const { watch } = open();
    await clock.advance(2 * MINUTE);
    server.mode = "down";
    watch.gesture();
    await settle();
    server.mode = "up";
    await clock.advance(90 * SECOND);
    expect(server.signals()).toHaveLength(2);
    expect(server.lastActivityAt).toBe(server.signals()[1].at);
  });
});

describe("expiry", () => {
  test("at the deadline the page is hidden, the server asked, and the page left", async () => {
    const { clock, server, open } = setup();
    const { seen } = open();
    await clock.advance(15 * MINUTE);
    expect(seen).toEqual(["hide", "leave"]);
    expect(server.asks()).toHaveLength(1);
  });

  test("an unreachable or failing server leaves too", async () => {
    for (const mode of ["down", "broken"] as const) {
      const { clock, server, open } = setup();
      const { seen } = open();
      server.mode = mode;
      await clock.advance(15 * MINUTE);
      expect(seen).toEqual(["hide", "leave"]);
    }
  });

  test("a session that turns out alive shows the page again and is watched anew", async () => {
    const { clock, server, open } = setup();
    const { seen } = open();
    // Activity on another device.
    await clock.advance(10 * MINUTE);
    server.lastActivityAt = clock.now();
    await clock.advance(5 * MINUTE);
    expect(seen).toEqual(["hide", "show"]);
    await clock.advance(10 * MINUTE);
    expect(seen).toEqual(["hide", "show", "hide", "leave"]);
  });

  test("a gesture after the deadline does not count", async () => {
    const { clock, server, open } = setup();
    const { watch, seen } = open();
    clock.sleep(HOUR);
    watch.gesture();
    await settle();
    expect(server.signals()).toHaveLength(0);
    expect(seen).toEqual(["hide", "leave"]);
  });

  test("waking up after the deadline, with a gesture waiting, sends nothing", async () => {
    const { clock, server, open } = setup({ idle: "8h", max: "1d" });
    const { watch } = open();
    await clock.advance(2 * MINUTE);
    watch.gesture();
    await settle();
    watch.gesture();
    clock.sleep(2 * HOUR);
    watch.wake();
    await settle();
    expect(server.signals()).toHaveLength(1);
  });

  test("the maximum ends the session however active, and no timer is longer than a minute", async () => {
    const { clock, server, open } = setup({ idle: "never", max: "30d" });
    const { seen } = open();
    await clock.advance(10 * MINUTE);
    expect(Math.max(...clock.delays)).toBeLessThanOrEqual(MINUTE);
    clock.sleep(SESSION_MAX_MS["30d"]);
    expect(seen).toEqual([]);
    await clock.advance(MINUTE);
    expect(seen).toEqual(["hide", "leave"]);
    expect(server.asks().length).toBeGreaterThan(0);
  });

  test("new limits from the server apply at once", async () => {
    const { server, open } = setup();
    const { watch, seen } = open();
    server.createdAt -= 2 * 24 * HOUR;
    watch.sync(server.status());
    await settle();
    expect(seen).toEqual(["hide", "leave"]);
  });
});

describe("several pages", () => {
  test("a gesture in one tab keeps the other one signed in, without the server being asked", async () => {
    const { clock, server, open } = setup();
    const first = open();
    const second = open();
    await clock.advance(10 * MINUTE);
    first.watch.gesture();
    await settle();
    await clock.advance(10 * MINUTE);
    expect(second.seen).toEqual([]);
    expect(server.asks()).toHaveLength(0);
  });

  test("two tabs share the one signal a minute", async () => {
    const { clock, server, open } = setup();
    const first = open();
    const second = open();
    await clock.advance(2 * MINUTE);
    first.watch.gesture();
    await settle();
    await clock.advance(5 * SECOND);
    second.watch.gesture();
    await settle();
    expect(server.signals()).toHaveLength(1);
    await clock.advance(5 * MINUTE);
    expect(server.signals()).toHaveLength(2);
  });

  test("what another User or a former session left neither delays nor triggers an expiry", async () => {
    for (const userId of ["ada", "eve"]) {
      for (const end of [1, Number.MAX_SAFE_INTEGER]) {
        const { clock, storage, open } = setup();
        storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ userId, idleEnd: end, maxEnd: end, sentAt: end, pendingAt: null }));
        const { seen } = open("ada");
        await clock.advance(14 * MINUTE);
        expect(seen).toEqual([]);
        await clock.advance(MINUTE);
        expect(seen).toEqual(["hide", "leave"]);
      }
    }
  });

  test("another User signed in on the same browser does not move this page's deadlines", async () => {
    const { clock, storage, open } = setup();
    const { seen } = open("ada");
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ userId: "eve", idleEnd: 1, maxEnd: 1, sentAt: 0, pendingAt: null }));
    await clock.advance(14 * MINUTE);
    expect(seen).toEqual([]);
  });
});

describe("an unusable storage does not break the page", () => {
  const broken: Record<string, () => Pick<Storage, "getItem" | "setItem">> = {
    absent: () => {
      throw new Error("SecurityError");
    },
    full: () => ({
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    }),
    garbage: () => ({ getItem: () => "{not json", setItem: () => undefined }),
  };
  for (const [name, storage] of Object.entries(broken)) {
    test(name, async () => {
      const clock = fakeClock();
      const server = fakeServer(clock);
      const { watch, seen } = page(clock, server, storage);
      watch.start(server.status());
      await clock.advance(10 * MINUTE);
      watch.gesture();
      await settle();
      await clock.advance(10 * MINUTE);
      expect(server.signals()).toHaveLength(1);
      expect(seen).toEqual([]);
      await clock.advance(5 * MINUTE);
      expect(seen).toEqual(["hide", "leave"]);
    });
  }
});

describe("a page the browser keeps aside", () => {
  test("is hidden as it is left, and neither a timer nor a gesture brings it back", async () => {
    const { clock, server, open } = setup();
    const { watch, seen } = open();
    watch.suspend();
    expect(seen).toEqual(["hide"]);

    watch.gesture();
    watch.wake();
    await clock.advance(10 * HOUR);
    expect(seen).toEqual(["hide"]);
    expect(server.calls).toHaveLength(0);
  });

  test("asks the server when it is seen again, long before its own deadline, and shows if the session is there", async () => {
    const { clock, server, open } = setup();
    const { watch, seen } = open();
    watch.suspend();
    await clock.advance(MINUTE);
    watch.recheck();
    await settle();
    expect(server.asks()).toHaveLength(1);
    expect(seen).toEqual(["hide", "hide", "show"]);
    // Watched again: the deadline still ends it.
    await clock.advance(10 * HOUR);
    expect(seen.at(-1)).toBe("leave");
  });

  test("goes to sign-in without ever showing when the session is gone", async () => {
    const { server, open } = setup();
    const { watch, seen } = open();
    watch.suspend();
    server.revoked = true;
    watch.recheck();
    await settle();
    expect(seen).not.toContain("show");
    expect(seen.at(-1)).toBe("leave");
  });

  test("is hidden at once when seen again, even if it was not told it was being left", async () => {
    const { open } = setup();
    const { watch, seen } = open();
    watch.recheck();
    expect(seen).toEqual(["hide"]);
  });

  test("is not shown by an answer asked for before it was left", async () => {
    const { clock, server, open } = setup();
    const { watch, seen } = open();
    clock.sleep(HOUR);
    server.lastActivityAt = clock.now() + 8 * HOUR;
    watch.recheck();
    watch.suspend();
    await settle();
    expect(seen).not.toContain("show");
    expect(seen).not.toContain("leave");
  });
});
