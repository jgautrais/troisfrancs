import { LONG_PRESS_MS, pressCancelled } from "./balance-chart";

type Timers = { set: (run: () => void, ms: number) => unknown; clear: (timer: unknown) => void };
const browserTimers: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

/**
 * A long press on one of several labels: `fire(id)` runs while the pointer is still down, and the click of that release must then be
 * ignored (`swallows`). No click follows a release outside the label: the next press or key forgets the pending one.
 */
export function longPress(fire: (id: string) => void, timers: Timers = browserTimers) {
  let press: { pointer: number; x: number; y: number; timer: unknown } | null = null;
  let fired: string | null = null;
  function cancel() {
    if (press) timers.clear(press.timer);
    press = null;
  }
  return {
    cancel,
    down(id: string, pointer: number, x: number, y: number) {
      cancel();
      fired = null;
      const timer = timers.set(() => {
        press = null;
        fired = id;
        fire(id);
      }, LONG_PRESS_MS);
      press = { pointer, x, y, timer };
    },
    move(pointer: number, x: number, y: number) {
      if (press?.pointer === pointer && pressCancelled(x - press.x, y - press.y)) cancel();
    },
    /** The pressing pointer was lifted, cancelled or left the label. */
    end(pointer: number) {
      if (press?.pointer === pointer) cancel();
    },
    /** A pointer went down somewhere: a second one cancels the press. */
    other(pointer: number) {
      if (press && press.pointer !== pointer) cancel();
    },
    /** A key was pressed: the click it makes is a new one. */
    key() {
      fired = null;
    },
    /** Whether this click ends a long press that fired; asks only once. */
    swallows(id: string): boolean {
      const yes = fired === id;
      if (yes) fired = null;
      return yes;
    },
  };
}
