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

describe("revealScales: names fixed on their places (owner 2026-11-30)", () => {
  it("no two shown names overlap at any zoom, and a shown name stays while zooming in", async () => {
    const { revealScales, clashes, CHIP_GAP_COARSE } = await import("./mapPlaceStack");
    const { MAP_PLACES } = await import("./villagePlaces");
    const { byLabelPriority } = await import("./mapLabelLod");
    const chips = byLabelPriority(MAP_PLACES).map((m) => ({ ...m.label, w: 24 + 12 * m.name.length, h: 24 }));
    const min = revealScales(chips, CHIP_GAP_COARSE);
    expect(min[0]).toBe(0);
    for (let s = 0.5; s < 12; s += 0.1) {
      const shown = chips.filter((_, i) => s >= min[i]!).map((c) => ({ left: c.x * s - c.w / 2, right: c.x * s + c.w / 2, top: c.z * s - c.h / 2, bottom: c.z * s + c.h / 2 }));
      for (let a = 0; a < shown.length; a++) for (let b = 0; b < a; b++) expect(clashes(shown[a]!, shown[b]!, { x: 1.9, y: 1.9 })).toBe(false);
    }
    expect(Math.max(...min)).toBeLessThan(7); // every name has room at the closest zoom (a 390 px phone: 7 px per metre)
  });
});

describe("meTagAmong: the tag keeps off the names where it can", () => {
  it("above when free, below when a name is above, the least covered side when all are taken", async () => {
    const { meTagAmong } = await import("./mapPlaceStack");
    const box = (x: number, y: number, w: number, h: number) => ({ left: x, right: x + w, top: y, bottom: y + h });
    const at = (chips: ReturnType<typeof box>[]) => meTagAmong(200, 400, 14, 60, 20, [], chips, 390, 844);
    expect(at([]).y).toBeLessThan(400);
    expect(at([box(180, 360, 40, 24)]).y).toBeGreaterThan(400);
    const full = [box(150, 350, 100, 34), box(217, 380, 90, 40), box(90, 380, 93, 40)];
    expect(at([...full, box(225, 432, 40, 24)]).y).toBeGreaterThan(400);
  });
});

describe("the '내 위치' tag touches its marker (owner review 2026-11-29: 80 px away it read as nobody's)", () => {
  const hit = (a: { left: number; right: number; top: number; bottom: number }, b: typeof a) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const tagBox = (p: { x: number; y: number }) => ({ left: p.x - 30, right: p.x + 30, top: p.y - 10, bottom: p.y + 10 });
  const ring = { left: 186, right: 214, top: 386, bottom: 414 }; // r 14 at (200, 400)
  it("above the ring, just touching it", async () => {
    const { meTagSpot, ME_TAG_GAP } = await import("./mapPlaceStack");
    const p = meTagSpot(200, 400, 14, 60, 20, [], 390, 844);
    expect(p).toEqual({ x: 200, y: 400 - 14 - ME_TAG_GAP - 10 });
    expect(hit(tagBox(p), ring)).toBe(false);
  });
  it("below where the top of the screen or the HUD is in the way, then aside", async () => {
    const { meTagSpot } = await import("./mapPlaceStack");
    expect(meTagSpot(200, 30, 14, 60, 20, [], 390, 844).y).toBeGreaterThan(30); // at the top edge
    const hud = [{ left: 150, right: 250, top: 340, bottom: 385 }];
    const below = meTagSpot(200, 400, 14, 60, 20, hud, 390, 844);
    expect(below.y).toBeGreaterThan(400);
    const aside = meTagSpot(200, 400, 14, 60, 20, [...hud, { left: 150, right: 250, top: 415, bottom: 460 }], 390, 844);
    expect(aside.y).toBe(400);
    expect(aside.x).toBeGreaterThan(200);
    expect(hit(tagBox(aside), ring)).toBe(false);
  });
  it("a marker under the zoom buttons: the tag slides out along its row, clear of them", async () => {
    const { meTagSpot } = await import("./mapPlaceStack");
    const stack = [{ left: 8, right: 60, top: 342, bottom: 502 }];
    const p = meTagSpot(40, 440, 14, 66, 24, stack, 390, 844);
    expect(p.y).toBe(440);
    expect(p.x - 33).toBeGreaterThanOrEqual(62);
    expect(p.x - 33).toBeLessThan(110);
  });
});
