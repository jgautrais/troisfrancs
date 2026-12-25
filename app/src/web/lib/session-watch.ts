/**
 * The page's side of the session limits: it signals the User's gestures, and notices that the session is over without
 * waiting for a call to be refused. The server decides; the deadlines kept here only say when to ask it.
 */
import { SESSION_IDLE_MS, type SessionStatus } from "../../shared/session-limits";

export const SESSION_STORAGE_KEY = "troisfrancs.session";

/** Between two signals. A little over the server's own minute, or a signal arriving early would be ignored. */
const SIGNAL_EVERY_MS = 61_000;
/** One action raises several events (press then click, key then input): they are one gesture. */
const SAME_GESTURE_MS = 1_000;
/** A gesture still waiting after this belongs to a page closed or asleep since: sending it would postpone for nothing. */
const PENDING_TTL_MS = 2 * 60_000;
/** Timers stop while a computer sleeps and overflow above 24.8 days: never wait longer than this before looking. */
const LOOK_EVERY_MS = 60_000;
/** An answer further than this from a full idle delay means the server did not record the activity. */
const NOT_RECORDED_MS = 5_000;
const ASK_TIMEOUT_MS = 10_000;

/** Shared between the pages and tabs of the browser; times are those of its clock. */
interface Stored {
  userId: string;
  /** Null when there is no idle limit. */
  idleEnd: number | null;
  maxEnd: number;
  sentAt: number;
  /** A gesture not signalled yet. */
  pendingAt: number | null;
}

export interface SessionWatchOptions {
  userId: string;
  now: () => number;
  /** Runs `run` in `ms`; returns the function that cancels. */
  schedule: (run: () => void, ms: number) => () => void;
  storage: () => Pick<Storage, "getItem" | "setItem">;
  /** A refused call (401) is the business of this function, not of the watch. */
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** Takes everything off the screen, and puts it back. */
  hide: () => void;
  show: () => void;
  /** To the sign-in page. */
  leave: () => void;
}

const isStored = (value: unknown): value is Stored => {
  const s = value as Partial<Stored> | null;
  return (
    !!s &&
    typeof s.userId === "string" &&
    (s.idleEnd === null || typeof s.idleEnd === "number") &&
    typeof s.maxEnd === "number" &&
    typeof s.sentAt === "number" &&
    (s.pendingAt === null || typeof s.pendingAt === "number")
  );
};

export function createSessionWatch({ userId, now, schedule, storage, fetch, hide, show, leave }: SessionWatchOptions) {
  let memory: Stored = { userId, idleEnd: null, maxEnd: Infinity, sentAt: 0, pendingAt: null };
  /** A storage that refuses a write may still answer with what it held before: it is not read any more. */
  let writable = true;
  let running = false;
  /** Nothing is looked at or signalled: an answer of the server is awaited, or the browser has put the page aside. */
  let holding = false;
  /** Number of the latest check: an older answer, from before the page was put aside, is dropped. */
  let latestCheck = 0;
  let cancel = () => {};

  function read(): Stored {
    if (writable) {
      try {
        const stored: unknown = JSON.parse(storage().getItem(SESSION_STORAGE_KEY) ?? "null");
        if (isStored(stored) && stored.userId === userId) return stored;
      } catch {
        // Unreadable: the page keeps its own count.
      }
    }
    return memory;
  }

  function write(changes: Partial<Stored>) {
    memory = { ...read(), ...changes };
    try {
      storage().setItem(SESSION_STORAGE_KEY, JSON.stringify(memory));
    } catch {
      writable = false;
    }
  }

  const deadlines = (status: SessionStatus) => ({
    idleEnd: status.idleLeftMs === null ? null : now() + status.idleLeftMs,
    maxEnd: now() + status.maxLeftMs,
  });
  const endOf = (s: Stored) => Math.min(s.idleEnd ?? Infinity, s.maxEnd);
  const over = () => now() >= endOf(read());

  function arm() {
    cancel();
    if (!running || holding) return;
    const s = read();
    const signal = s.pendingAt === null ? Infinity : s.sentAt + SIGNAL_EVERY_MS - now();
    cancel = schedule(look, Math.max(0, Math.min(endOf(s) - now(), signal, LOOK_EVERY_MS)));
  }

  function look() {
    if (!running || holding) return;
    if (over()) return void ask();
    const s = read();
    if (s.pendingAt !== null) {
      if (now() - s.pendingAt > PENDING_TTL_MS) write({ pendingAt: null });
      else if (now() - s.sentAt >= SIGNAL_EVERY_MS) void signal();
    }
    arm();
  }

  async function signal() {
    const sentAt = now();
    write({ sentAt, pendingAt: null });
    try {
      const res = await fetch("/api/me/activity", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", keepalive: true });
      if (res.ok) {
        const status: SessionStatus = await res.json();
        const ignored = status.idleLeftMs !== null && SESSION_IDLE_MS[status.idle] - status.idleLeftMs > NOT_RECORDED_MS;
        write({ ...deadlines(status), ...(ignored && { pendingAt: sentAt }) });
      } else if (res.status >= 500) write({ pendingAt: sentAt });
    } catch {
      write({ pendingAt: sentAt });
    }
    arm();
  }

  /** Takes the page off the screen until the server has said the session is still there. */
  async function ask() {
    const mine = ++latestCheck;
    holding = true;
    cancel();
    hide();
    let status: SessionStatus | null = null;
    try {
      const res = await fetch("/api/me/session", { signal: AbortSignal.timeout(ASK_TIMEOUT_MS) });
      if (res.ok) status = await res.json();
    } catch {
      // Unreachable: nothing says the session is still there.
    }
    // Stopped meanwhile: the page is being left, it stays hidden.
    if (!running || mine !== latestCheck) return;
    if (!status) return leave();
    holding = false;
    write(deadlines(status));
    show();
    arm();
  }

  return {
    /** At the load of a page: what the server says replaces whatever was stored. */
    start(status: SessionStatus) {
      const before = read();
      const recent = before.pendingAt !== null && now() - before.pendingAt <= PENDING_TTL_MS;
      write({
        ...deadlines(status),
        sentAt: Math.min(before.sentAt, now()),
        pendingAt: recent ? before.pendingAt : null,
      });
      running = true;
      look();
    },
    /** The User did something in the page. */
    gesture() {
      if (!running || holding) return;
      // Too late to count.
      if (over()) return void ask();
      const since = now() - read().sentAt;
      if (since >= SIGNAL_EVERY_MS) void signal();
      else if (since >= SAME_GESTURE_MS) write({ pendingAt: now() });
      arm();
    },
    /** The page is seen again, the computer woke up, or another tab wrote: look without waiting for the timer. */
    wake: look,
    /** The browser keeps the page aside: hidden before it can be put back, and nothing runs meanwhile. */
    suspend() {
      latestCheck++;
      holding = true;
      cancel();
      hide();
    },
    /** The page is put back as it was, perhaps long after a sign-out: nothing is shown before the server answers. */
    recheck() {
      if (running) void ask();
    },
    /** The server's answer to a change of the limits. */
    sync(status: SessionStatus) {
      write(deadlines(status));
      look();
    },
    stop() {
      running = false;
      cancel();
    },
  };
}

export type SessionWatch = ReturnType<typeof createSessionWatch>;
