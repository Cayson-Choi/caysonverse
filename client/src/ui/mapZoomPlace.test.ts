import { describe, expect, it } from "vitest";
import { ZOOM_STACK_GAP, placeZoomStack, type Rect } from "./mapZoomPlace";

const box = (left: number, top: number, w: number, h: number): Rect => ({ left, top, right: left + w, bottom: top + h });
const hit = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

describe("the map's zoom stack: on the left edge, near the middle, clear of the HUD", () => {
  const W = 52;
  const H = 160;
  it("the middle of the left edge when it is free", () => {
    const p = placeZoomStack([], 390, 844, W, H);
    expect(p.x).toBe(ZOOM_STACK_GAP);
    expect(p.y).toBeCloseTo((844 - H) / 2, 6);
  });
  it("below the top-left column and above a left-handed player's jump button", () => {
    const hud = [box(12, 12, 96, 30), box(12, 50, 72, 48), box(12, 106, 72, 48), box(12, 162, 48, 48), box(16, 600, 56, 56), box(16, 700, 56, 56)];
    const p = placeZoomStack(hud, 390, 844, W, H);
    expect(hud.some((r) => hit(box(p.x, p.y, W, H), r))).toBe(false);
    expect(p.x).toBe(ZOOM_STACK_GAP);
  });
  it("a small phone with the ride card opened and the joystick under it: the right edge, over nothing", () => {
    const hud = [box(12, 60, 232, 400), box(0, 480, 160, 187), box(300, 12, 63, 180), box(300, 560, 63, 80)];
    const p = placeZoomStack(hud, 375, 667, W, H);
    expect(hud.some((r) => hit(box(p.x, p.y, W, H), r))).toBe(false);
    expect(p.x + W).toBeLessThanOrEqual(375 - ZOOM_STACK_GAP);
  });
  it("a phone on its side with no room on the edge: moved right, past the controls in the way", () => {
    const hud = [box(12, 12, 72, 150), box(12, 170, 56, 56), box(12, 300, 56, 56)];
    const p = placeZoomStack(hud, 844, 390, W, H);
    expect(hud.some((r) => hit(box(p.x, p.y, W, H), r))).toBe(false);
    expect(p.x).toBeGreaterThan(ZOOM_STACK_GAP);
    expect(p.y + H).toBeLessThanOrEqual(390);
  });
});
