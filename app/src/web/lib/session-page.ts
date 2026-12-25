/**
 * Ties the session watch to the document of a signed-in page: the gestures, the wake-ups, the screen taken off, and
 * the one way out to the sign-in page.
 */
import type { SessionStatus } from "../../shared/session-limits";
import { apiFetch, whenUnauthorized } from "./api";
import { loginAddress } from "./session-address";
import { createSessionWatch, SESSION_STORAGE_KEY, type SessionWatch } from "./session-watch";
import { createVeil } from "./veil";

/** What counts as activity: what the User does, never what the page does by itself. */
const GESTURES = ["pointerdown", "click", "keydown", "input", "wheel", "touchstart", "touchmove"] as const;

export function createSessionPage() {
  const veil = createVeil();
  let watch: SessionWatch | null = null;
  let left = false;
  /** Where signing out leads, while it is under way: the calls refused by then must not choose another address. */
  let signingOut: string | null = null;

  /** Once, however many calls are refused at the same time. */
  function leave() {
    if (left) return;
    left = true;
    watch?.stop();
    veil.hide();
    location.assign(signingOut ?? loginAddress(location));
  }

  whenUnauthorized(leave);

  const gesture = (event: Event) => event.isTrusted && watch?.gesture();
  const wake = () => document.visibilityState === "visible" && watch?.wake();
  // The browser may keep a page whole when it is left, and put it back with "back" long after a sign-out made from
  // another page: it is taken off the screen as it goes, so it comes back hidden.
  const pagehide = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    veil.hide();
    watch?.suspend();
  };
  const pageshow = (event: PageTransitionEvent) => {
    if (!event.persisted) return void watch?.wake();
    // A page left for sign-in, or left before it was watched: asked for again, and the server guards it.
    if (left || !watch) location.reload();
    else watch.recheck();
  };
  const storage = (event: StorageEvent) => event.key === SESSION_STORAGE_KEY && watch?.wake();

  for (const type of GESTURES) addEventListener(type, gesture, { capture: true, passive: true });
  document.addEventListener("visibilitychange", wake);
  addEventListener("focus", wake);
  addEventListener("pagehide", pagehide);
  addEventListener("pageshow", pageshow);
  addEventListener("storage", storage);

  return {
    leave,
    /** Starts watching, from what the server said when the page loaded. */
    watch(userId: string, status: SessionStatus) {
      watch = createSessionWatch({
        userId,
        now: () => Date.now(),
        schedule: (run, ms) => {
          const timer = setTimeout(run, ms);
          return () => clearTimeout(timer);
        },
        storage: () => localStorage,
        fetch: apiFetch,
        hide: veil.hide,
        show: veil.show,
        leave,
      });
      watch.start(status);
    },
    sync: (status: SessionStatus) => watch?.sync(status),
    /** Signing out by oneself: to the sign-in page, with nothing to come back to. */
    async signOut(run: () => Promise<unknown>, address = "/login") {
      signingOut = address;
      try {
        await run();
      } catch (error) {
        signingOut = null;
        throw error;
      }
      leave();
    },
  };
}

export type SessionPage = ReturnType<typeof createSessionPage>;
