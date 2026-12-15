import { describe, expect, test } from "bun:test";
import {
  DEFAULT_VIEW,
  activeFilterCount,
  apiQuery,
  changeFilter,
  chooseCategory,
  choosePayee,
  changePage,
  clearFilters,
  defaultOperationsTo,
  defaultView,
  isDefaultView,
  groupsByDay,
  parseView,
  showsRunningBalance,
  sortBy,
  viewSearch,
} from "./account-view";

describe("the view in the address", () => {
  test("the browser's day goes with the query when given (the Budget lines)", () => {
  expect(apiQuery("acc1", DEFAULT_VIEW, "2026-12-14")).toBe("accountId=acc1&sort=date&dir=desc&page=1&pageSize=50&today=2026-12-14");
});

test("no parameter is the default view", () => {
    expect(parseView("")).toEqual(DEFAULT_VIEW);
    expect(DEFAULT_VIEW).toEqual({ page: 1, sort: "date", dir: "desc", from: "", to: "", cleared: "all", estimated: false, direction: "all", q: "", category: "", subcategory: "", payee: "", accounts: [], currency: "", type: "all" });
  });

  test("the default view writes nothing", () => {
    expect(viewSearch(DEFAULT_VIEW)).toBe("");
  });

  test("a view survives a round trip", () => {
    const view = { page: 3, sort: "amount" as const, dir: "asc" as const, from: "2026-01-01", to: "2026-02-28", cleared: "no" as const, direction: "out" as const, estimated: true, q: "café du coin", category: "", subcategory: "", payee: "", accounts: [], currency: "", type: "all" as const };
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

  test("the page of all the operations filtered on an account declines the running balance it never shows", () => {
    expect(apiQuery(undefined, { ...DEFAULT_VIEW, accounts: ["acc1"] })).toBe("accountId=acc1&balance=no&sort=date&dir=desc&page=1&pageSize=50");
    expect(apiQuery(undefined, DEFAULT_VIEW)).toBe("sort=date&dir=desc&page=1&pageSize=50");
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

describe("the category facet in the address", () => {
  test("a category and a subcategory survive a round trip, written as category and subcategory", () => {
    const view = { ...DEFAULT_VIEW, category: "Ab12", subcategory: "Cd34" };
    expect(viewSearch(view)).toBe("?category=Ab12&subcategory=Cd34");
    expect(parseView(viewSearch(view))).toEqual(view);
  });

  test("no category is written as none, and carries no subcategory", () => {
    expect(viewSearch({ ...DEFAULT_VIEW, category: "none" })).toBe("?category=none");
    expect(parseView("?category=none&subcategory=Cd34")).toEqual({ ...DEFAULT_VIEW, category: "none" });
  });

  test("a subcategory without category is ignored", () => {
    expect(parseView("?subcategory=Cd34")).toEqual(DEFAULT_VIEW);
  });

  test("a malformed value is ignored without error", () => {
    expect(parseView("?category=a%20b&subcategory=x")).toEqual(DEFAULT_VIEW);
    expect(parseView("?category=Ab12&subcategory=%E0")).toEqual({ ...DEFAULT_VIEW, category: "Ab12" });
  });

  test("choosing a category goes back to page 1 and clears the subcategory of another one", () => {
    const view = { ...DEFAULT_VIEW, page: 4, category: "Ab12", subcategory: "Cd34" };
    expect(chooseCategory(view, "Zz99")).toEqual({ ...DEFAULT_VIEW, page: 1, category: "Zz99" });
    expect(chooseCategory(view, "Ab12", "Ef56")).toEqual({ ...DEFAULT_VIEW, category: "Ab12", subcategory: "Ef56" });
    expect(chooseCategory(view, "none", "Ef56")).toEqual({ ...DEFAULT_VIEW, category: "none" });
    expect(chooseCategory(view, "")).toEqual(DEFAULT_VIEW);
  });

  test("the facet counts as one filter, turns the list flat and goes to the API", () => {
    const view = { ...DEFAULT_VIEW, category: "Ab12", subcategory: "Cd34" };
    expect(activeFilterCount(view)).toBe(1);
    expect(showsRunningBalance(view)).toBe(false);
    expect(new URLSearchParams(apiQuery("acc", view)).get("categoryId")).toBe("Ab12");
    expect(new URLSearchParams(apiQuery("acc", view)).get("subcategoryId")).toBe("Cd34");
    expect(new URLSearchParams(apiQuery("acc", { ...DEFAULT_VIEW, category: "none" })).get("categoryId")).toBe("none");
    expect(new URLSearchParams(apiQuery("acc", DEFAULT_VIEW)).has("categoryId")).toBe(false);
  });

  test("clearing the filters clears the facet", () => {
    expect(clearFilters({ ...DEFAULT_VIEW, category: "Ab12", sort: "amount" })).toEqual({ ...DEFAULT_VIEW, sort: "amount" });
  });
});

describe("the payee facet in the address", () => {
  test("a payee survives a round trip, written as payee", () => {
    const view = { ...DEFAULT_VIEW, payee: "Ab12" };
    expect(viewSearch(view)).toBe("?payee=Ab12");
    expect(parseView("?payee=Ab12")).toEqual(view);
  });
  test("no payee is written as none", () => {
    expect(viewSearch({ ...DEFAULT_VIEW, payee: "none" })).toBe("?payee=none");
    expect(parseView("?payee=none").payee).toBe("none");
  });
  test("a value that cannot be an identifier is ignored", () => {
    expect(parseView("?payee=a%20b")).toEqual(DEFAULT_VIEW);
    expect(parseView("?payee=%E0")).toEqual(DEFAULT_VIEW);
    expect(parseView("?payee=")).toEqual(DEFAULT_VIEW);
  });
  test("choosing a payee goes back to page 1 and counts as a filter", () => {
    const view = { ...DEFAULT_VIEW, page: 4 };
    expect(choosePayee(view, "Ab12")).toEqual({ ...DEFAULT_VIEW, page: 1, payee: "Ab12" });
    expect(activeFilterCount(choosePayee(view, "none"))).toBe(1);
    expect(showsRunningBalance(choosePayee(view, "Ab12"))).toBe(false);
  });
  test("the API gets payeeId, and clearing the filters clears the payee", () => {
    expect(new URLSearchParams(apiQuery("acc", { ...DEFAULT_VIEW, payee: "none" })).get("payeeId")).toBe("none");
    expect(new URLSearchParams(apiQuery("acc", DEFAULT_VIEW)).has("payeeId")).toBe(false);
    expect(clearFilters({ ...DEFAULT_VIEW, payee: "Ab12", sort: "amount" })).toEqual({ ...DEFAULT_VIEW, sort: "amount" });
  });
});

describe("the subcategory facet: no subcategory", () => {
  test("`subcategory=none` goes with a category, in the address and in the API query", () => {
    const view = { ...DEFAULT_VIEW, category: "Ab12", subcategory: "none" };
    expect(viewSearch(view)).toBe("?category=Ab12&subcategory=none");
    expect(parseView("?category=Ab12&subcategory=none")).toEqual(view);
    expect(Object.fromEntries(new URLSearchParams(apiQuery("acc", view)))).toMatchObject({ categoryId: "Ab12", subcategoryId: "none" });
  });
  test("without a category of its own, it is ignored, like any subcategory", () => {
    expect(parseView("?subcategory=none")).toEqual(DEFAULT_VIEW);
    expect(parseView("?category=none&subcategory=none")).toEqual({ ...DEFAULT_VIEW, category: "none" });
  });
  test("choosing it keeps the category and goes back to page 1", () => {
    expect(chooseCategory({ ...DEFAULT_VIEW, page: 3, category: "Ab12" }, "Ab12", "none")).toEqual({ ...DEFAULT_VIEW, category: "Ab12", subcategory: "none" });
  });
});

describe("the account and currency facets (page of all the operations)", () => {
  test("they survive a round trip when the page is the portfolio's, written as account and currency", () => {
    const view = { ...DEFAULT_VIEW, accounts: ["Ac12"], currency: "USD" };
    expect(viewSearch(view)).toBe("?account=Ac12&currency=USD");
    expect(parseView("?account=Ac12&currency=USD", { portfolio: true })).toEqual(view);
  });
  test("several accounts are repeated parameters and survive a round trip; duplicates and malformed ids go", () => {
    const view = { ...DEFAULT_VIEW, accounts: ["Ac12", "Bd34"] };
    expect(viewSearch(view)).toBe("?account=Ac12&account=Bd34");
    expect(parseView("?account=Ac12&account=Bd34", { portfolio: true })).toEqual(view);
    expect(parseView("?account=Ac12&account=a%20b&account=Ac12&account=Bd34", { portfolio: true }).accounts).toEqual(["Ac12", "Bd34"]);
    expect(activeFilterCount(view)).toBe(1);
  });
  test("the API query repeats accountId for each account and declines the balance", () => {
    expect(new URLSearchParams(apiQuery(undefined, { ...DEFAULT_VIEW, accounts: ["Ac12", "Bd34"] })).getAll("accountId")).toEqual(["Ac12", "Bd34"]);
    expect(apiQuery(undefined, { ...DEFAULT_VIEW, accounts: ["Ac12", "Bd34"] })).toContain("balance=no");
  });
  test("the page of one account ignores them", () => {
    expect(parseView("?account=Ac12&currency=USD")).toEqual(DEFAULT_VIEW);
  });
  test("a value that cannot be one is ignored", () => {
    expect(parseView("?account=a%20b&currency=usd", { portfolio: true })).toEqual(DEFAULT_VIEW);
    expect(parseView("?currency=EURO&account=%E0", { portfolio: true })).toEqual(DEFAULT_VIEW);
    expect(parseView("?currency=", { portfolio: true })).toEqual(DEFAULT_VIEW);
  });
  test("they count as filters, turn the list flat and clear with the others", () => {
    expect(activeFilterCount({ ...DEFAULT_VIEW, accounts: ["Ac12"] })).toBe(1);
    expect(activeFilterCount({ ...DEFAULT_VIEW, currency: "EUR" })).toBe(1);
    expect(showsRunningBalance({ ...DEFAULT_VIEW, currency: "EUR" })).toBe(false);
    expect(clearFilters({ ...DEFAULT_VIEW, accounts: ["Ac12"], currency: "EUR", sort: "amount" })).toEqual({ ...DEFAULT_VIEW, sort: "amount" });
    expect(changeFilter({ ...DEFAULT_VIEW, page: 3 }, { currency: "EUR" })).toEqual({ ...DEFAULT_VIEW, currency: "EUR", page: 1 });
  });
  test("the API query of the whole portfolio has no accountId unless the account facet is set; the account page ignores both", () => {
    const view = { ...DEFAULT_VIEW, currency: "USD" };
    const all = new URLSearchParams(apiQuery(undefined, view));
    expect(all.has("accountId")).toBe(false);
    expect(all.get("currency")).toBe("USD");
    expect(new URLSearchParams(apiQuery(undefined, { ...view, accounts: ["Ac12"] })).get("accountId")).toBe("Ac12");
    const one = new URLSearchParams(apiQuery("acc", { ...view, accounts: ["Ac12"] }));
    expect(one.get("accountId")).toBe("acc");
    expect(one.has("currency")).toBe(false);
  });
});

describe("the Type filter", () => {
  test("it is in the address as `type`, only for the page of all the operations", () => {
    expect(parseView("?type=transfer", { portfolio: true }).type).toBe("transfer");
    expect(parseView("?type=operation", { portfolio: true }).type).toBe("operation");
    expect(viewSearch({ ...DEFAULT_VIEW, type: "transfer" })).toBe("?type=transfer");
    expect(parseView("?type=transfer").type).toBe("all");
    expect(parseView("?type=other", { portfolio: true }).type).toBe("all");
  });

  test("it is sent to the API as `type`, and counts as an active filter", () => {
    const view = { ...DEFAULT_VIEW, type: "transfer" as const };
    expect(new URLSearchParams(apiQuery(undefined, view)).get("type")).toBe("transfer");
    expect(new URLSearchParams(apiQuery(undefined, DEFAULT_VIEW)).has("type")).toBe(false);
    expect(new URLSearchParams(apiQuery("acc1", view)).has("type")).toBe(false);
    expect(activeFilterCount(view)).toBe(1);
    expect(showsRunningBalance(view)).toBe(false);
  });

  test("changing it goes back to page 1, clearing the filters resets it", () => {
    expect(changeFilter({ ...DEFAULT_VIEW, page: 4 }, { type: "operation" })).toEqual({ ...DEFAULT_VIEW, type: "operation", page: 1 });
    expect(clearFilters({ ...DEFAULT_VIEW, type: "transfer" }).type).toBe("all");
  });
});

describe("the estimated filter", () => {
  test("it lives in the address as est=1 and only when on", () => {
    expect(viewSearch({ ...DEFAULT_VIEW, estimated: true })).toBe("?est=1");
    expect(parseView("?est=1").estimated).toBe(true);
    expect(parseView("?est=0").estimated).toBe(false);
    expect(parseView("?est=yes").estimated).toBe(false);
  });

  test("it combines with the other filters, counts as one and turns the balance column off", () => {
    const view = changeFilter({ ...DEFAULT_VIEW, page: 4 }, { estimated: true, cleared: "no" });
    expect(view.page).toBe(1);
    expect(viewSearch(view)).toBe("?cleared=no&est=1");
    expect(activeFilterCount(view)).toBe(2);
    expect(showsRunningBalance(view)).toBe(false);
    expect(clearFilters(view).estimated).toBe(false);
  });

  test("the API gets estimated=true, and nothing when off", () => {
    expect(new URLSearchParams(apiQuery("a1", { ...DEFAULT_VIEW, estimated: true })).get("estimated")).toBe("true");
    expect(new URLSearchParams(apiQuery("a1", DEFAULT_VIEW)).has("estimated")).toBe(false);
  });
});

describe("the default upper date of the page of all the operations", () => {
  test("the last day of the month after the current month", () => {
    expect(defaultOperationsTo("2026-12-10")).toBe("2027-01-31");
    expect(defaultOperationsTo("2026-01-31")).toBe("2026-02-28");
    expect(defaultOperationsTo("2027-01-05")).toBe("2027-02-28");
    expect(defaultOperationsTo("2023-12-31")).toBe("2024-01-31");
    expect(defaultOperationsTo("2023-01-15")).toBe("2023-02-28");
    expect(defaultOperationsTo("2024-01-15")).toBe("2024-02-29");
  });

  const defaultTo = "2027-01-31";
  const portfolio = { portfolio: true, defaultTo };

  test("an address without `to` gets the default, shown as the To filter and counted as one", () => {
    const view = parseView("", portfolio);
    expect(view.to).toBe(defaultTo);
    expect(activeFilterCount(view)).toBe(1);
    // An upper date does not change the balance of a row: the account page keeps its column.
    expect(showsRunningBalance(view)).toBe(true);
    expect(showsRunningBalance({ ...view, from: "2026-01-01" })).toBe(false);
    expect(apiQuery(undefined, view)).toContain(`to=${defaultTo}`);
  });

  test("the default writes nothing in the address; a changed or cleared date is written", () => {
    expect(viewSearch(parseView("", portfolio), { defaultTo })).toBe("");
    expect(viewSearch({ ...DEFAULT_VIEW, to: "2026-06-30" }, { defaultTo })).toBe("?to=2026-06-30");
    expect(viewSearch({ ...DEFAULT_VIEW, to: "" }, { defaultTo })).toBe("?to=");
  });

  test("an empty `to` is all dates and holds after a reload; an address with a date keeps it", () => {
    expect(parseView("?to=", portfolio).to).toBe("");
    expect(parseView("?to=2026-03-31", portfolio).to).toBe("2026-03-31");
    expect(parseView(viewSearch({ ...DEFAULT_VIEW, to: "" }, { defaultTo }), portfolio).to).toBe("");
    expect(parseView("?to=garbage", portfolio).to).toBe("");
  });

  test("other filters keep the default `to`; clearing the filters clears it too", () => {
    expect(parseView("?cleared=no&from=2026-01-01", portfolio)).toMatchObject({ from: "2026-01-01", to: defaultTo, cleared: "no" });
    expect(viewSearch(parseView("?cleared=no", portfolio), { defaultTo })).toBe("?cleared=no");
    const cleared = clearFilters(parseView("?cleared=no", portfolio));
    expect(cleared.to).toBe("");
    expect(viewSearch(cleared, { defaultTo })).toBe("?to=");
  });

  test("a `from` after the default is not turned into an empty range", () => {
    expect(parseView("?from=2027-06-01", portfolio)).toMatchObject({ from: "2027-06-01", to: "" });
  });

  test("an account page has the default too, and its filters stay those of one account", () => {
    const account = { portfolio: false, defaultTo };
    expect(parseView("", account)).toMatchObject({ to: defaultTo, accounts: [], currency: "" });
    expect(viewSearch(parseView("", account), { defaultTo })).toBe("");
    expect(parseView("?to=", account).to).toBe("");
    expect(apiQuery("acc1", parseView("", account))).toContain(`to=${defaultTo}`);
  });

  test("without a default (the callers that pass none), nothing changes", () => {
    expect(parseView("", { portfolio: true }).to).toBe("");
    expect(viewSearch({ ...DEFAULT_VIEW, to: "2026-06-30" })).toBe("?to=2026-06-30");
  });

  test("an upper date alone keeps the list grouped by day, on every page of operations; any other filter flattens it", () => {
    const view = parseView("", portfolio);
    expect(activeFilterCount(view)).toBe(1);
    expect(groupsByDay(view)).toBe(true);
    expect(groupsByDay(parseView("?to=2026-06-30", portfolio))).toBe(true);
    expect(groupsByDay(parseView("?from=2026-01-01", portfolio))).toBe(false);
    expect(groupsByDay(parseView("?cleared=no", portfolio))).toBe(false);
    expect(groupsByDay(parseView("?sort=amount", portfolio))).toBe(false);
    expect(groupsByDay({ ...DEFAULT_VIEW, to: "2026-06-30" })).toBe(true);
    expect(groupsByDay(DEFAULT_VIEW)).toBe(true);
  });
});

describe("the default view of an account page", () => {
  const to = defaultOperationsTo("2026-12-11");

  test("ends on the last day of the month after today, with no filter, newest first", () => {
    expect(to).toBe("2027-01-31");
    expect(defaultView(to)).toEqual({ ...DEFAULT_VIEW, to: "2027-01-31" });
    expect(isDefaultView(defaultView(to), to)).toBe(true);
    expect(parseView("", { defaultTo: to })).toEqual(defaultView(to));
  });

  test("any other end date, filter, sort or page is not the default", () => {
    const base = defaultView(to);
    for (const change of [{ to: "" }, { to: "2027-03-31" }, { from: "2026-12-01" }, { cleared: "no" as const }, { q: "x" }, { sort: "amount" as const }, { dir: "asc" as const }, { page: 2 }, { estimated: true }, { direction: "in" as const }]) {
      expect(isDefaultView({ ...base, ...change }, to)).toBe(false);
    }
  });

  test("resetting a view gives the default one back", () => {
    const odd = { ...defaultView(to), to: "", cleared: "yes" as const, sort: "amount" as const, page: 3 };
    expect(isDefaultView(defaultView(to), to)).toBe(true);
    expect(viewSearch(defaultView(to), { defaultTo: to })).toBe("");
    expect(isDefaultView(odd, to)).toBe(false);
  });
});
