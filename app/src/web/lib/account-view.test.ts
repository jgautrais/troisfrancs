import { describe, expect, test } from "bun:test";
import {
  DEFAULT_VIEW,
  activeFilterCount,
  apiQuery,
  changeFilter,
  changePage,
  clearFilters,
  parseView,
  showsRunningBalance,
  sortBy,
  viewSearch,
} from "./account-view";

describe("the view in the address", () => {
  test("no parameter is the default view", () => {
    expect(parseView("")).toEqual(DEFAULT_VIEW);
    expect(DEFAULT_VIEW).toEqual({ page: 1, sort: "date", dir: "desc", from: "", to: "", cleared: "all", direction: "all", q: "" });
  });

  test("the default view writes nothing", () => {
    expect(viewSearch(DEFAULT_VIEW)).toBe("");
  });

  test("a view survives a round trip", () => {
    const view = { page: 3, sort: "amount" as const, dir: "asc" as const, from: "2026-01-01", to: "2026-02-28", cleared: "no" as const, direction: "out" as const, q: "café du coin" };
    expect(parseView(viewSearch(view))).toEqual(view);
  });

  test("only what differs from the default is written", () => {
    expect(viewSearch({ ...DEFAULT_VIEW, page: 2 })).toBe("?page=2");
    expect(viewSearch({ ...DEFAULT_VIEW, cleared: "yes" })).toBe("?cleared=yes");
  });

  test("a value the API would refuse falls back to the default", () => {
    const view = parseView("?page=0&sort=colour&dir=up&from=2026-02-30&to=nope&cleared=maybe&direction=sideways");
    expect(view).toEqual(DEFAULT_VIEW);
    expect(parseView("?page=abc").page).toBe(1);
    // The server refuses a page above 1 000 000: the address falls back to the first page instead of an error.
    expect(parseView("?page=1000000").page).toBe(1_000_000);
    expect(parseView("?page=1000001").page).toBe(1);
    expect(parseView("?page=999999999").page).toBe(1);
    expect(parseView("?page=2.5").page).toBe(1);
  });

  test("a search longer than the API accepts is cut", () => {
    expect(parseView(`?q=${"a".repeat(300)}`).q).toHaveLength(200);
  });
});

describe("changes of the view", () => {
  test("changing a filter goes back to page 1", () => {
    const view = { ...DEFAULT_VIEW, page: 3 };
    expect(changeFilter(view, { cleared: "yes" })).toEqual({ ...DEFAULT_VIEW, cleared: "yes", page: 1 });
    expect(changeFilter(view, { q: "a" }).page).toBe(1);
  });

  test("a click on a sort header: a new column starts in its natural order, the same one flips", () => {
    expect(sortBy(DEFAULT_VIEW, "date")).toMatchObject({ sort: "date", dir: "asc", page: 1 });
    expect(sortBy(DEFAULT_VIEW, "amount")).toMatchObject({ sort: "amount", dir: "desc" });
    expect(sortBy(DEFAULT_VIEW, "description")).toMatchObject({ sort: "description", dir: "asc" });
    expect(sortBy({ ...DEFAULT_VIEW, sort: "amount", dir: "desc", page: 4 }, "amount")).toMatchObject({ dir: "asc", page: 1 });
  });

  test("changing page keeps the rest", () => {
    expect(changePage({ ...DEFAULT_VIEW, q: "a" }, 2)).toEqual({ ...DEFAULT_VIEW, q: "a", page: 2 });
  });

  test("clearing the filters keeps the sort", () => {
    const view = { ...DEFAULT_VIEW, sort: "amount" as const, dir: "asc" as const, from: "2026-01-01", cleared: "yes" as const, q: "x", page: 2 };
    expect(clearFilters(view)).toEqual({ ...DEFAULT_VIEW, sort: "amount", dir: "asc" });
  });

  test("the active filters are counted, sort and page are not filters", () => {
    expect(activeFilterCount(DEFAULT_VIEW)).toBe(0);
    expect(activeFilterCount({ ...DEFAULT_VIEW, sort: "amount", page: 2 })).toBe(0);
    expect(activeFilterCount({ ...DEFAULT_VIEW, from: "2026-01-01", to: "2026-02-01", direction: "in", q: "a" })).toBe(4);
  });

  test("the running balance shows only by date, unfiltered", () => {
    expect(showsRunningBalance(DEFAULT_VIEW)).toBe(true);
    expect(showsRunningBalance({ ...DEFAULT_VIEW, dir: "asc", page: 2 })).toBe(true);
    expect(showsRunningBalance({ ...DEFAULT_VIEW, sort: "amount" })).toBe(false);
    expect(showsRunningBalance({ ...DEFAULT_VIEW, q: "a" })).toBe(false);
  });
});

describe("the API query", () => {
  test("names the account and the page size, and leaves out what is not set", () => {
    expect(apiQuery("acc1", DEFAULT_VIEW)).toBe("accountId=acc1&sort=date&dir=desc&page=1&pageSize=50");
  });

  test("carries every filter", () => {
    const query = apiQuery("acc1", { ...DEFAULT_VIEW, page: 2, sort: "amount", dir: "asc", from: "2026-01-01", to: "2026-01-31", cleared: "no", direction: "in", q: "café & co" });
    const params = new URLSearchParams(query);
    expect(Object.fromEntries(params)).toEqual({
      accountId: "acc1", sort: "amount", dir: "asc", page: "2", pageSize: "50",
      from: "2026-01-01", to: "2026-01-31", cleared: "no", direction: "in", q: "café & co",
    });
  });
});
