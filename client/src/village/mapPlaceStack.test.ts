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
    expect(mapPlaceZRange(false)).toEqual([13, 1]);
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

describe("a phone's whole-village map: every place keeps its name (owner 2026-11-29: '폰 지도를 끝까지 줄이면 이름 몇 개가 숨겨져요')", () => {
  const box = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h });
  it("leaderSpot finds a clear spot near a boxed-in chip (where chipSpot gives up), on the screen, within reach", async () => {
    const { chipSpot, leaderSpot, clashes, CHIP_GAP_SMALL, LEADER_MAX_COARSE } = await import("./mapPlaceStack");
    const chip = box(150, 400, 60, 22);
    const around = [-70, 0, 70].flatMap((dx) => [-26, 0, 26].map((dy) => box(150 + dx, 400 + dy, 60, 22)));
    expect(chipSpot(chip, around, 375, 812, CHIP_GAP_SMALL)).toBeNull();
    const s = leaderSpot(chip, around, 375, 812, CHIP_GAP_SMALL, LEADER_MAX_COARSE)!;
    expect(s).not.toBeNull();
    const r = box(150 + s.dx, 400 + s.dy, 60, 22);
    expect(around.some((d) => clashes(r, d, CHIP_GAP_SMALL))).toBe(false);
    expect(Math.hypot(s.dx, s.dy)).toBeLessThanOrEqual(LEADER_MAX_COARSE);
    expect(r.left).toBeGreaterThanOrEqual(4);
    expect(r.right).toBeLessThanOrEqual(371);
  });
  it("a tidy spot first: not on another place's point, not across a line already drawn, its own line past no chip", async () => {
    const { leaderSpot, segHitsBox, CHIP_GAP_SMALL } = await import("./mapPlaceStack");
    const chip = box(100, 100, 60, 22);
    const taken = [box(140, 96, 60, 22)]; // a neighbour over half of it
    const other = { x: 130, y: 70 }; // another place's point right above
    const line = { a: { x: 60, y: 140 }, b: { x: 200, y: 140 } }; // a leader line just below
    const s = leaderSpot(chip, taken, 375, 812, CHIP_GAP_SMALL, 200, [other], [line])!;
    const r = box(100 + s.dx, 100 + s.dy, 60, 22);
    expect(other.x > r.left - 8 && other.x < r.right + 8 && other.y > r.top - 8 && other.y < r.bottom + 8).toBe(false);
    expect(segHitsBox(line.a, line.b, r, -2)).toBe(false);
    expect(segHitsBox({ x: 130 + s.dx, y: 111 + s.dy }, { x: 130, y: 111 }, taken[0], 1)).toBe(false);
  });
  it("stay: where it rests first when that is clear; null only when nothing within reach is", async () => {
    const { leaderSpot, CHIP_GAP_SMALL } = await import("./mapPlaceStack");
    expect(leaderSpot(box(100, 100, 60, 22), [], 375, 812, CHIP_GAP_SMALL, 200, [], [], true)).toEqual({ dx: 0, dy: 0 });
    const wall = [box(0, 0, 375, 812)];
    expect(leaderSpot(box(100, 100, 60, 22), wall, 375, 812, CHIP_GAP_SMALL, 200)).toBeNull();
  });
  it("segHitsBox: through, beside, ending short", async () => {
    const { segHitsBox } = await import("./mapPlaceStack");
    const b = box(10, 10, 20, 20);
    expect(segHitsBox({ x: 0, y: 20 }, { x: 40, y: 20 }, b)).toBe(true);
    expect(segHitsBox({ x: 0, y: 40 }, { x: 40, y: 40 }, b)).toBe(false);
    expect(segHitsBox({ x: 0, y: 20 }, { x: 5, y: 20 }, b)).toBe(false);
    expect(segHitsBox({ x: 0, y: 0 }, { x: 40, y: 40 }, b)).toBe(true);
  });
  it("onItsPlace: a chip still over its point needs no line", async () => {
    const { onItsPlace } = await import("./mapPlaceStack");
    expect(onItsPlace(box(100, 100, 60, 22), 12, 0)).toBe(true);
    expect(onItsPlace(box(100, 100, 60, 22), 0, 26)).toBe(false);
  });
  it("smallChips: only a phone, only far out, with a gap so a chip never flickers between the sizes", async () => {
    const { smallChips } = await import("./mapPlaceStack");
    expect(smallChips(false, 1.2, true)).toBe(true); // 375x812, whole village
    expect(smallChips(false, 1.9, true)).toBe(true); // 812x375
    expect(smallChips(false, 1.2, false)).toBe(false); // a PC: never
    expect(smallChips(false, 2.6, true)).toBe(false);
    expect(smallChips(true, 2.6, true)).toBe(true); // in the gap: stays as it was
    expect(smallChips(true, 3.0, true)).toBe(false);
    expect(smallChips(false, NaN, true)).toBe(false);
  });
});
