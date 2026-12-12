import { describe, expect, test } from "bun:test";
import { DEFAULT_PROJECTION, PROJECTIONS, projectedIsApproximate, projectionDate, projectionStart } from "./account-balances";

describe("projection date", () => {
  test("end of month and end of year", () => {
    expect(projectionDate("month", "2026-12-01")).toBe("2026-12-31");
    expect(projectionDate("year", "2026-12-01")).toBe("2026-12-31");
    expect(projectionDate("month", "2026-02-10")).toBe("2026-02-28");
    expect(projectionDate("month", "2028-02-10")).toBe("2028-02-29");
    expect(projectionDate("month", "2026-04-30")).toBe("2026-04-30");
    expect(projectionDate("year", "2026-03-05")).toBe("2026-12-31");
  });

  test("the choices, month first", () => {
    expect(PROJECTIONS).toEqual(["month", "year"]);
  });
});

describe("approximate projected balance", () => {
  test("only an estimated contribution marks it", () => {
    expect(projectedIsApproximate({ projectedEstimated: true })).toBe(true);
    expect(projectedIsApproximate({ projectedEstimated: false })).toBe(false);
    expect(projectedIsApproximate({ projectedEstimated: null })).toBe(false);
    expect(projectedIsApproximate({})).toBe(false);
  });
});

describe("projection period", () => {
  test("starts on the first day of the month or of the year", () => {
    expect(projectionStart("month", "2026-12-11")).toBe("2026-12-01");
    expect(projectionStart("month", "2026-02-28")).toBe("2026-02-01");
    expect(projectionStart("year", "2026-12-11")).toBe("2026-01-01");
  });

  test("the default is the first choice of the selector", () => {
    expect(DEFAULT_PROJECTION).toBe("month");
    expect(DEFAULT_PROJECTION).toBe(PROJECTIONS[0]);
  });
});
