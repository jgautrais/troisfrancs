/** The two limits of a session: how long it survives without activity, and how long it lasts at most, from sign-in. */
export const SESSION_IDLE_VALUES = ["15m", "1h", "8h", "never"] as const;
export const SESSION_MAX_VALUES = ["1d", "7d", "30d"] as const;

export type SessionIdle = (typeof SESSION_IDLE_VALUES)[number];
export type SessionMax = (typeof SESSION_MAX_VALUES)[number];

export interface SessionLimits {
  idle: SessionIdle;
  max: SessionMax;
}

export const DEFAULT_SESSION_LIMITS: SessionLimits = { idle: "8h", max: "7d" };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Milliseconds of each value; "never" has none. */
export const SESSION_IDLE_MS: Record<SessionIdle, number> = { "15m": 15 * MINUTE, "1h": HOUR, "8h": 8 * HOUR, never: Infinity };
export const SESSION_MAX_MS: Record<SessionMax, number> = { "1d": DAY, "7d": 7 * DAY, "30d": 30 * DAY };

export const isSessionIdle = (value: unknown): value is SessionIdle => (SESSION_IDLE_VALUES as readonly unknown[]).includes(value);
export const isSessionMax = (value: unknown): value is SessionMax => (SESSION_MAX_VALUES as readonly unknown[]).includes(value);

/** Whether going from one pair of limits to another lengthens at least one of the two. */
export const lengthensSession = (from: SessionLimits, to: SessionLimits) =>
  SESSION_IDLE_MS[to.idle] > SESSION_IDLE_MS[from.idle] || SESSION_MAX_MS[to.max] > SESSION_MAX_MS[from.max];

/** What the server tells a page of its session: delays left rather than dates, the browser clock may be wrong. */
export interface SessionStatus extends SessionLimits {
  /** Limits imposed on the instance, that the User cannot change. */
  fixed: boolean;
  /** What lengthening a limit asks for. */
  confirm: "password" | "recent";
  idleLeftMs: number | null;
  maxLeftMs: number;
}
