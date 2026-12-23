import { describe, expect, test } from "bun:test";
import { dataChanged, offerRecentRows, onAddRequested, onDataChanged, recentRows, requestAdd, type DataChange } from "./app-events";

describe("data changed", () => {
  test("every listener is told, until it stops listening", () => {
    const seen: DataChange[] = [];
    const stop = onDataChanged((change) => seen.push(change));
    dataChanged({ flash: "op1" });
    dataChanged();
    stop();
    dataChanged();
    expect(seen).toEqual([{ flash: "op1" }, {}]);
  });

  test("whoever made the change is not told of it", () => {
    const calls: string[] = [];
    const page = () => calls.push("page");
    const stops = [onDataChanged(page), onDataChanged(() => calls.push("navigation"))];
    dataChanged({}, page);
    stops.forEach((stop) => stop());
    expect(calls).toEqual(["navigation"]);
  });
});

describe("add requests", () => {
  test("carry the element that gets the focus back", () => {
    const openers: unknown[] = [];
    const stop = onAddRequested((opener) => openers.push(opener));
    const button = {} as HTMLElement;
    requestAdd(button);
    requestAdd();
    stop();
    requestAdd();
    expect(openers).toEqual([button, null]);
  });
});

describe("recent rows", () => {
  test("are those of the page that offers them, none otherwise", () => {
    expect(recentRows()).toEqual({ filings: [], payees: [] });
    const rows = { filings: [{ categoryId: "c", subcategoryId: null }], payees: [{ payeeId: "p" }] };
    const stop = offerRecentRows(() => rows);
    expect(recentRows()).toEqual(rows);
    stop();
    expect(recentRows()).toEqual({ filings: [], payees: [] });
  });
});
