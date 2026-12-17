import { describe, expect, test } from "bun:test";
import { capTiles, fitTiles, raisedHands } from "../src/lib/call-grid";

const wide = { ratio: 16 / 9, gap: 12 };

describe("fitTiles", () => {
  test("one tile fills the box's limiting side", () => {
    expect(fitTiles({ width: 1600, height: 450 }, 1, wide)).toEqual({ columns: 1, width: 800, height: 450 });
  });

  test("a wide box puts six tiles in three columns, a tall one in two", () => {
    expect(fitTiles({ width: 1200, height: 500 }, 6, wide).columns).toBe(3);
    expect(fitTiles({ width: 700, height: 900 }, 6, wide).columns).toBe(2);
  });

  test("tiles grow with the box", () => {
    const small = fitTiles({ width: 800, height: 500 }, 6, wide);
    const big = fitTiles({ width: 1400, height: 800 }, 6, wide);
    expect(big.width).toBeGreaterThan(small.width);
  });

  test("never under the least width: as many columns as fit, and the box scrolls", () => {
    const fit = fitTiles({ width: 700, height: 200 }, 30, { ...wide, minWidth: 160 });
    expect(fit.columns).toBe(4);
    expect(fit.width).toBeGreaterThanOrEqual(160);
  });

  test("square tiles on a phone, at least two columns", () => {
    const fit = fitTiles({ width: 358, height: 560 }, 2, { ratio: 1, gap: 8, minColumns: 2 });
    expect(fit).toEqual({ columns: 2, width: 175, height: 175 });
  });
});

describe("capTiles", () => {
  test("all of them under the cap", () => {
    expect(capTiles([1, 2, 3], 6)).toEqual({ shown: [1, 2, 3], more: [] });
  });

  test("past it, the last place stands for the rest", () => {
    expect(capTiles([1, 2, 3, 4, 5, 6, 7, 8], 6)).toEqual({ shown: [1, 2, 3, 4, 5], more: [6, 7, 8] });
  });
});

test("raisedHands lists hands in the order they went up", () => {
  const list = [
    { id: "a", hand: 30 },
    { id: "b", hand: null },
    { id: "c", hand: 10 },
  ];
  expect(raisedHands(list).map((m) => m.id)).toEqual(["c", "a"]);
});
