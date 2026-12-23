import { describe, expect, test } from "bun:test";
import { cutEdges, markedRow, revealScroll } from "./side-accounts";
import { parseRoute } from "./routes";

describe("the edges where the list is cut", () => {
  test("none when everything shows", () => {
    expect(cutEdges({ scrollTop: 0, clientHeight: 200, scrollHeight: 200 })).toEqual({ above: false, below: false });
  });

  test("below at the start, both in the middle, above at the end", () => {
    expect(cutEdges({ scrollTop: 0, clientHeight: 100, scrollHeight: 300 })).toEqual({ above: false, below: true });
    expect(cutEdges({ scrollTop: 50, clientHeight: 100, scrollHeight: 300 })).toEqual({ above: true, below: true });
    expect(cutEdges({ scrollTop: 200, clientHeight: 100, scrollHeight: 300 })).toEqual({ above: true, below: false });
  });

  test("a fraction of a pixel left by zoom is not a cut", () => {
    expect(cutEdges({ scrollTop: 199.4, clientHeight: 100, scrollHeight: 300 })).toEqual({ above: true, below: false });
  });
});

describe("the row marked as the current page", () => {
  const ids = ["a1", "a2"];

  test("is that of the account on screen, when the list shows it", () => {
    expect(markedRow(parseRoute("/w/w/accounts/a2"), ids, true)).toBe("a2");
  });

  test("is none with the list or the menu folded: the Accounts entry is marked instead", () => {
    expect(markedRow(parseRoute("/w/w/accounts/a2"), ids, false)).toBeNull();
  });

  test("is none for an account that is not listed, nor on another page", () => {
    expect(markedRow(parseRoute("/w/w/accounts/gone"), ids, true)).toBeNull();
    expect(markedRow(parseRoute("/w/w/accounts"), ids, true)).toBeNull();
  });
});

describe("the scroll that shows a row", () => {
  const list = { scrollTop: 100, clientHeight: 100 };

  test("stays when the row is already whole in view", () => {
    expect(revealScroll(list, { top: 120, height: 36 })).toBe(100);
  });

  test("moves as little as needed, up or down", () => {
    expect(revealScroll(list, { top: 36, height: 36 })).toBe(36);
    expect(revealScroll(list, { top: 300, height: 36 })).toBe(236);
  });
});
