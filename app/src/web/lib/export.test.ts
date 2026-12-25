import { expect, test } from "bun:test";
import { DEFAULT_VIEW } from "./account-view";
import en from "../../../messages/en.json";
import fr from "../../../messages/fr.json";
import { csvExportUrl, download, jsonExportUrl } from "./export";

test("the CSV address carries the filters and the sort of the view, the language and the browser's day, no page", () => {
  const view = { ...DEFAULT_VIEW, page: 3, sort: "amount" as const, dir: "asc" as const, q: " loyer ", to: "2026-03-31", accounts: ["abc", "def"], type: "transfer" as const };
  const url = new URL(csvExportUrl("w1", view, "fr", "2026-12-25"), "http://x");
  expect(url.pathname).toBe("/api/workspaces/w1/operations/export");
  expect([...url.searchParams]).toEqual([
    ["accountId", "abc"], ["accountId", "def"], ["sort", "amount"], ["dir", "asc"], ["to", "2026-03-31"],
    ["q", "loyer"], ["type", "transfer"], ["today", "2026-12-25"], ["locale", "fr"],
  ]);
});

test("the JSON address carries the browser's day", () => {
  expect(jsonExportUrl("w1", "2026-12-25")).toBe("/api/workspaces/w1/export?today=2026-12-25");
});

/** A `fetch` answering one status, and what was asked of it and clicked. */
function fakes(answer: number | Error) {
  const calls: string[] = [];
  const request = async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method} ${url}`);
    if (answer instanceof Error) throw answer;
    return new Response(null, { status: answer });
  };
  const save = (url: string) => void calls.push(`save ${url}`);
  return { calls, request, save };
}

test("an accepted export is checked with HEAD, then left to the browser to download", async () => {
  const { calls, request, save } = fakes(200);
  expect(await download("/x", { request, save })).toBeNull();
  expect(calls).toEqual(["HEAD /x", "save /x"]);
});

test("a refusal or a network failure downloads nothing and gives a message of both catalogs", async () => {
  for (const [answer, key] of [
    [503, "export_error_busy"],
    [404, "export_error"],
    [500, "export_error"],
    [new TypeError("offline"), "export_error"],
  ] as const) {
    const { calls, request, save } = fakes(answer);
    expect(await download("/x", { request, save })).toBe(key);
    expect(calls).toEqual(["HEAD /x"]);
    expect(key in en && key in fr).toBe(true);
  }
});
