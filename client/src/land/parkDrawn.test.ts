import { describe, expect, it } from "vitest";
import { PARK_CLEAN_FRAMES, PARK_DRAWN_CAP_MS, parkCleanStreak, parkDrawn } from "./parkDrawn";

describe("when the park counts as drawn", () => {
  const run = (frames: [held: number, pending: number][]) => frames.reduce((s, [h, p], i) => parkCleanStreak(s, i + 1, h, p), 0);
  it("after clean frames in a row, the first two aside", () => {
    expect(run([[0, 0], [0, 0]])).toBe(0);
    expect(run([[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]])).toBe(PARK_CLEAN_FRAMES);
  });
  it("a draw held back, or a compile running, starts the count again", () => {
    expect(run([[0, 0], [0, 0], [0, 0], [4, 0], [0, 0]])).toBe(1);
    expect(run([[0, 0], [0, 0], [0, 0], [0, 2], [0, 0]])).toBe(1);
  });
  it("never longer than the cap, and not by time before it", () => {
    expect(parkDrawn(PARK_CLEAN_FRAMES, 10)).toBe(true);
    expect(parkDrawn(0, PARK_DRAWN_CAP_MS - 1)).toBe(false);
    expect(parkDrawn(0, PARK_DRAWN_CAP_MS + 1)).toBe(true);
  });
});
