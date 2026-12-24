import { beforeEach, describe, expect, test } from "bun:test";
import { longPress } from "./long-press";

let pending: { run: () => void; ms: number } | null;
let fired: string[];
const make = () =>
  longPress((id) => fired.push(id), {
    set: (run, ms) => (pending = { run, ms }),
    clear: () => (pending = null),
  });
const elapse = () => {
  const p = pending;
  pending = null;
  p?.run();
};

beforeEach(() => {
  pending = null;
  fired = [];
});

describe("longPress", () => {
  test("fires at 300 ms while still pressed, and swallows the click of that release once", () => {
    const press = make();
    press.down("a", 1, 10, 10);
    expect(pending?.ms).toBe(300);
    elapse();
    expect(fired).toEqual(["a"]);
    press.end(1);
    expect(press.swallows("a")).toBe(true);
    expect(press.swallows("a")).toBe(false);
  });
  test("a short press does not fire and its click goes through", () => {
    const press = make();
    press.down("a", 1, 10, 10);
    press.end(1);
    expect(pending).toBeNull();
    expect(press.swallows("a")).toBe(false);
  });
  test("moving over 9 px or a second pointer cancels", () => {
    const press = make();
    press.down("a", 1, 10, 10);
    press.move(1, 15, 15);
    expect(pending).not.toBeNull();
    press.move(1, 10, 20);
    expect(pending).toBeNull();
    press.down("a", 1, 10, 10);
    press.other(2);
    expect(pending).toBeNull();
    expect(fired).toEqual([]);
  });
  test("another pointer moving or lifting changes nothing", () => {
    const press = make();
    press.down("a", 1, 10, 10);
    press.move(2, 100, 100);
    press.end(2);
    press.other(1);
    expect(pending).not.toBeNull();
  });
  test("when no click follows, the next press or key is not swallowed", () => {
    const press = make();
    press.down("a", 1, 10, 10);
    elapse();
    press.down("a", 1, 10, 10);
    press.end(1);
    expect(press.swallows("a")).toBe(false);
    press.down("a", 1, 10, 10);
    elapse();
    press.key();
    expect(press.swallows("a")).toBe(false);
  });
  test("only the pressed label swallows", () => {
    const press = make();
    press.down("a", 1, 10, 10);
    elapse();
    expect(press.swallows("b")).toBe(false);
  });
  test("cancel clears the timer", () => {
    const press = make();
    press.down("a", 1, 10, 10);
    press.cancel();
    expect(pending).toBeNull();
  });
});
