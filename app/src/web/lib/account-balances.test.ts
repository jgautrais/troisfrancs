import { describe, expect, test } from "bun:test";
import { PROJECTIONS, projectionDate } from "./account-balances";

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
