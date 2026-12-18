import { describe, expect, test } from "bun:test";
import { bubbleLeft, bubbleSide, compactAmount, dropOverlaps, longAxis, shortAxis, yAxis, zeroY } from "./balance-chart-axis";

const run = (from: string, count: number): string[] => {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  for (let i = 0; i < count; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
};

describe("yAxis", () => {
  test("about three round gridlines, a margin of at least 8% of a step on each side", () => {
    const a = yAxis({ min: 0, max: 1000, forceZero: false, plotHeight: 200, factor: 1 });
    expect(a.ticks).toEqual([0, 500, 1000]);
    expect(a.domain[0]).toBeLessThan(0);
    expect(a.domain[1]).toBeGreaterThanOrEqual(1000 + 0.08 * 500);
  });
  test("steps are 1, 2, 2.5, 5 or 10 times a power of ten", () => {
    expect(yAxis({ min: 100, max: 225, forceZero: false, plotHeight: 200, factor: 1 }).ticks).toEqual([100, 150, 200]);
    expect(yAxis({ min: 0, max: 5, forceZero: false, plotHeight: 200, factor: 1 }).ticks).toEqual([0, 2.5, 5]);
  });
  test("a short plot has about two gridlines", () => {
    expect(yAxis({ min: 0, max: 1000, forceZero: false, plotHeight: 120, factor: 1 }).ticks).toEqual([0, 1000]);
  });
  test("zero is not forced in the short view, and forced in the long ones", () => {
    const short = yAxis({ min: 9000, max: 9400, forceZero: false, plotHeight: 200, factor: 1 });
    expect(short.domain[0]).toBeGreaterThan(8000);
    expect(short.ticks.includes(0)).toBe(false);
    const long = yAxis({ min: 9000, max: 9400, forceZero: true, plotHeight: 200, factor: 1 });
    expect(long.domain[0]).toBeLessThanOrEqual(0);
    expect(long.ticks.includes(0)).toBe(true);
  });
  test("negative values and negative-only series", () => {
    const a = yAxis({ min: -300, max: 100, forceZero: false, plotHeight: 200, factor: 1 });
    expect(a.ticks.includes(0)).toBe(true);
    const b = yAxis({ min: -900, max: -300, forceZero: true, plotHeight: 200, factor: 1 });
    expect(b.domain[1]).toBeGreaterThanOrEqual(0);
  });
  test("very large amounts keep round steps", () => {
    const a = yAxis({ min: 0, max: 12_345_678, forceZero: true, plotHeight: 200, factor: 1 });
    expect(a.ticks).toEqual([0, 5_000_000, 10_000_000]);
    expect(a.step).toBe(5_000_000);
  });
  test("a flat line spans the value plus or minus one nice step of 10% of it", () => {
    const a = yAxis({ min: 1000, max: 1000, forceZero: false, plotHeight: 200, factor: 1 });
    expect(a.domain[0]).toBeLessThan(900);
    expect(a.domain[1]).toBeGreaterThan(1100);
    expect(a.ticks).toEqual([900, 1000, 1100]);
    expect(a.domain[1] - a.domain[0]).toBeLessThan(400);
  });
  test("a flat line at zero spans one major unit at least", () => {
    const a = yAxis({ min: 0, max: 0, forceZero: true, plotHeight: 200, factor: 1 });
    expect(a.ticks).toEqual([-1, 0, 1]);
  });
  test("amounts are minor units: the factor converts them", () => {
    const a = yAxis({ min: 0, max: 100_000, forceZero: false, plotHeight: 200, factor: 100 });
    expect(a.ticks).toEqual([0, 500, 1000]);
  });
});

describe("compactAmount", () => {
  test("compact figure, currency symbol, real minus", () => {
    expect(compactAmount(1200, "fr", "EUR")).toBe("1,2\u00a0k\u00a0€");
    expect(compactAmount(-300, "fr", "EUR")).toBe("−300\u00a0€");
    expect(compactAmount(1200, "en", "EUR")).toBe("€1.2K");
    expect(compactAmount(-300, "en", "EUR")).toBe("−€300");
  });
  test("keeps the digits that tell two gridlines apart", () => {
    expect(compactAmount(5400, "fr", "EUR", 200)).toBe("5,4\u00a0k\u00a0€");
    expect(compactAmount(5000, "fr", "EUR", 1000)).toBe("5\u00a0k\u00a0€");
    expect(compactAmount(5450, "fr", "EUR", 50)).toBe("5\u202f450\u00a0€");
    expect(compactAmount(1.5, "en", "EUR", 0.5)).toBe("€1.5");
  });
});

describe("dropOverlaps", () => {
  test("a label that would touch its neighbour is dropped", () => {
    const labels = [
      { x: 0, text: "7 déc." },
      { x: 20, text: "14" },
      { x: 80, text: "21" },
    ];
    expect(dropOverlaps(labels, 6, 6.4).map((l) => l.text)).toEqual(["7 déc.", "21"]);
  });
  test("nothing dropped when there is room", () => {
    const labels = [{ x: 0, text: "a" }, { x: 100, text: "b" }];
    expect(dropOverlaps(labels, 6, 6.4)).toHaveLength(2);
  });
});

describe("shortAxis", () => {
  const days = run("2026-12-05", 60); // Sat 5 Dec 2026 .. 2027-02-02
  const axis = shortAxis(days, "fr", 600, 0, 592);
  test("one tick per Monday", () => {
    expect(axis.ticks.map((t) => days[t.index])).toEqual(days.filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1));
  });
  test("the label names the month the first time and when the month changes", () => {
    const text = axis.labels.map((l) => l.text);
    expect(text[0]).toBe("7 déc.");
    expect(text[1]).toBe("14");
    expect(text).toContain("4 janv.");
    expect(text).toContain("1 févr.");
  });
  test("edge labels are anchored inside", () => {
    const first = shortAxis(run("2026-12-07", 20), "fr", 600, 0, 592);
    expect(first.labels[0]!.anchor).toBe("start");
  });
  test("a narrow plot drops labels instead of overlapping them", () => {
    const narrow = shortAxis(days, "fr", 200, 0, 192);
    expect(narrow.labels.length).toBeLessThan(axis.labels.length);
    expect(narrow.ticks).toHaveLength(axis.ticks.length);
  });
});

describe("longAxis", () => {
  const days = run("2026-01-01", 365);
  const axis = longAxis(days, "fr", 0, 600);
  test("a hairline on the first of every month", () => {
    expect(axis.ticks.map((t) => days[t.index]!.slice(5))).toEqual(["01-01", "02-01", "03-01", "04-01", "05-01", "06-01", "07-01", "08-01", "09-01", "10-01", "11-01", "12-01"]);
  });
  test("initials centred in their month, in the language of the app", () => {
    expect(axis.labels.map((l) => l.text).join("")).toBe("JFMAMJJASOND");
    const jan = axis.labels[0]!;
    expect(jan.x).toBeCloseTo((15 / 364) * 600, 0);
  });
  test("the year sits under the first month of the period and under every January", () => {
    expect(axis.years.map((y) => y.text)).toEqual(["2026"]);
    const two = longAxis(run("2026-07-01", 365), "fr", 0, 600);
    expect(two.years.map((y) => y.text)).toEqual(["2026", "2027"]);
  });
  test("a month cut by the period (under 10 days) has no label", () => {
    const cut = longAxis(run("2026-01-25", 120), "fr", 0, 600);
    expect(cut.labels[0]!.text).not.toBe("J");
    expect(cut.labels.map((l) => l.text).join("")).toBe("FMAM");
  });
  test("months narrower than 14px show every k-th initial", () => {
    const narrow = longAxis(days, "fr", 0, 120);
    expect(narrow.labels.length).toBeLessThan(12);
    expect(narrow.labels.length).toBeGreaterThan(1);
  });
});

describe("bubble placement", () => {
  test("right of the bar in the left half, left of it in the right half", () => {
    expect(bubbleSide(100, 0, 600)).toBe("right");
    expect(bubbleSide(299, 0, 600)).toBe("right");
    expect(bubbleSide(301, 0, 600)).toBe("left");
  });
  test("the side changes only when the bar crosses the middle", () => {
    expect(bubbleSide(0, 0, 600)).toBe("right");
    expect(bubbleSide(600, 0, 600)).toBe("left");
  });
  test("14px from the bar, kept inside the chart, 2px from its edges", () => {
    expect(bubbleLeft("right", 100, 200, 600)).toBe(114);
    expect(bubbleLeft("left", 400, 200, 600)).toBe(186);
    expect(bubbleLeft("right", 580, 200, 600)).toBe(398);
    expect(bubbleLeft("left", 10, 200, 600)).toBe(2);
  });
});

describe("zeroY", () => {
  test("position of 0 on the plot, top to bottom", () => {
    expect(zeroY([-100, 300], 10, 410)).toBe(310);
  });
  test("the edge counts, outside the scale gives null", () => {
    expect(zeroY([0, 50], 0, 100)).toBe(100);
    expect(zeroY([20, 50], 0, 100)).toBeNull();
    expect(zeroY([-50, -20], 0, 100)).toBeNull();
  });
});
