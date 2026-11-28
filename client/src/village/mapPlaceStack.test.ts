import { describe, expect, it } from "vitest";
import { MAP_CHIP_Z, MAP_PICKED_Z, mapPlaceZRange } from "./mapPlaceStack";

describe("the map's place chips: the picked card is above every other chip (QA 2026-11-20)", () => {
  it("the lowest z-index the picked place can get is above the highest of any other chip", () => {
    expect(Math.min(...MAP_PICKED_Z)).toBeGreaterThan(Math.max(...MAP_CHIP_Z));
  });
  it("and it stays below the HUD (z-index 20 and up: the buttons, the chat, the emoji row)", () => {
    expect(Math.max(...MAP_PICKED_Z)).toBeLessThan(20);
  });
  it("mapPlaceZRange picks the ranges", () => {
    expect(mapPlaceZRange(true)).toEqual([19, 14]);
    expect(mapPlaceZRange(false)).toEqual([13, 0]);
  });
});

describe("the picked place's label is remounted when it is picked (drei writes z-index only when the label moves)", () => {
  it("the key differs between picked and idle, so the z range is recomputed on a still map", async () => {
    const { mapPlaceKey } = await import("./mapPlaceStack");
    expect(mapPlaceKey(true)).not.toBe(mapPlaceKey(false));
  });
});

describe("chipSpot: a map chip keeps clear of the other chips and the HUD (fix/flows-1129)", () => {
  const box = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h });
  it("stays where it is when nothing is in the way", async () => {
    const { chipSpot, CHIP_GAP_FINE } = await import("./mapPlaceStack");
    expect(chipSpot(box(100, 100, 80, 30), [box(300, 100, 80, 30)], 1280, 800, CHIP_GAP_FINE)).toEqual({ dx: 0, dy: 0 });
  });
  it("케이슨랜드 under the PC's chat bar steps up above it, a little way only", async () => {
    const { chipSpot, CHIP_GAP_FINE } = await import("./mapPlaceStack");
    const chip = box(329, 744, 106, 30);
    const chat = box(374, 742, 490, 36);
    const s = chipSpot(chip, [chat], 1280, 800, CHIP_GAP_FINE) ?? chipSpot(chip, [chat], 1280, 800, CHIP_GAP_FINE, true)!;
    expect(s).not.toBeNull();
    expect(chip.bottom + s.dy).toBeLessThanOrEqual(chat.top - CHIP_GAP_FINE.y);
    expect(Math.abs(s.dy)).toBeLessThanOrEqual(40);
  });
  it("a house beside another moves a short step instead of losing its name; boxed in, nowhere (null)", async () => {
    const { chipSpot, CHIP_GAP_FINE } = await import("./mapPlaceStack");
    const s = chipSpot(box(260, 551, 73, 26), [box(312, 551, 73, 26)], 1280, 800, CHIP_GAP_FINE);
    expect(s).not.toBeNull();
    const around = [-80, 0, 80].flatMap((dx) => [-60, -30, 0, 30, 60].map((dy) => box(260 + dx, 551 + dy, 73, 26)));
    expect(chipSpot(box(260, 551, 73, 26), around, 1280, 800, CHIP_GAP_FINE)).toBeNull();
  });
  it("a phone keeps 12 px between chips (their 48 px presses never overlap); never off the screen", async () => {
    const { chipSpot, CHIP_GAP_COARSE } = await import("./mapPlaceStack");
    const s = chipSpot(box(100, 450, 80, 36), [box(100, 400, 80, 36)], 375, 812, CHIP_GAP_COARSE)!;
    expect(450 + s.dy - (400 + 36)).toBeGreaterThanOrEqual(12);
    // at the top edge with a chip below it: no step up off the screen, so one down past the other or aside
    expect(chipSpot(box(100, 4, 80, 36), [box(100, 4, 80, 36)], 375, 812, CHIP_GAP_COARSE)).toBeNull(); // no half step clears it
    const t = chipSpot(box(100, 4, 80, 36), [box(100, 4, 80, 36)], 375, 812, CHIP_GAP_COARSE, true)!;
    expect(t.dy).toBeGreaterThan(0);
  });
});
