import { describe, expect, it } from "vitest";
import {
  OV_STEP_RATIO,
  canZoomIn,
  canZoomOut,
  glideHeight,
  mapScale,
  maxZoomStep,
  pinchHeight,
  scaleText,
  stepHeight,
  stepIn,
  stepOut,
  wheelHeight,
  zoomLevel,
} from "./overviewZoom";

describe("the map's zoom steps (owner 2026-11-29: + / − like a navigation app)", () => {
  it("steps run from the whole-map fit (0) to the closest zoom, about OV_STEP_RATIO apart", () => {
    // a PC 1280x800 (fit ~ 191 m, closest ~ 53 m) and a tall phone 390x844 (fit ~ 638 m, closest ~ 114 m): 3 steps each
    for (const [fit, min] of [
      [191, 52.8],
      [638, 114],
    ]) {
      const n = maxZoomStep(fit, min);
      expect(n).toBe(3);
      expect(stepHeight(0, fit, min)).toBeCloseTo(fit, 6);
      expect(stepHeight(n, fit, min)).toBeCloseTo(min, 6);
      const ratio = stepHeight(1, fit, min) / stepHeight(0, fit, min);
      expect(Math.abs(ratio - OV_STEP_RATIO)).toBeLessThan(0.12);
      for (let k = 0; k < n; k++) expect(stepHeight(k + 1, fit, min)).toBeLessThan(stepHeight(k, fit, min));
    }
    expect(maxZoomStep(10, 15)).toBe(1); // a map smaller than the closest zoom still has a step to show
    expect(stepHeight(-3, 190, 15)).toBeCloseTo(190, 6); // clamped
    expect(stepHeight(99, 190, 15)).toBeCloseTo(15, 6);
  });
  it("zoomLevel reads any height back as a (fractional) step", () => {
    for (let k = 0; k <= maxZoomStep(190, 15); k++) expect(zoomLevel(stepHeight(k, 190, 15), 190, 15)).toBeCloseTo(k, 6);
    const between = zoomLevel(Math.sqrt(stepHeight(1, 190, 15) * stepHeight(2, 190, 15)), 190, 15);
    expect(between).toBeCloseTo(1.5, 6);
    expect(zoomLevel(0, 190, 15)).toBe(0);
  });
  it("+ goes to the next whole step in, − to the next one out; dimmed at the ends", () => {
    expect(stepIn(0, 4)).toBe(1);
    expect(stepIn(1.4, 4)).toBe(2);
    expect(stepIn(1.99, 4)).toBe(3); // a glide that ends a hair short counts as on its step
    expect(stepIn(4, 4)).toBe(4);
    expect(stepOut(3)).toBe(2);
    expect(stepOut(2.6)).toBe(2);
    expect(stepOut(2.01)).toBe(1);
    expect(stepOut(0)).toBe(0);
    expect(canZoomIn(3.99, 4)).toBe(false);
    expect(canZoomIn(3.5, 4)).toBe(true);
    expect(canZoomOut(0.01)).toBe(false);
    expect(canZoomOut(0.5)).toBe(true);
  });
  it("the glide reaches its goal in well under a second and lands exactly on it", () => {
    let h = 190;
    let t = 0;
    let done = false;
    while (!done && t < 2) {
      const g = glideHeight(h, 95, 1 / 60);
      h = g.height;
      done = g.done;
      t += 1 / 60;
    }
    expect(done).toBe(true);
    expect(h).toBe(95);
    expect(t).toBeLessThan(0.9);
    expect(glideHeight(100, 50, 1 / 60).height).toBeLessThan(100);
    expect(glideHeight(100, 50, 1 / 60).height).toBeGreaterThan(50);
  });
  it("the wheel and a pinch zoom by a share of the height (the same feel near and far)", () => {
    expect(wheelHeight(100, 100)).toBeGreaterThan(100); // wheel down: further out
    expect(wheelHeight(100, -100)).toBeLessThan(100);
    expect(wheelHeight(200, 100) / 200).toBeCloseTo(wheelHeight(50, 100) / 50, 9);
    expect(pinchHeight(100, 100, 200)).toBe(50); // fingers apart twice as wide: twice as close
    expect(pinchHeight(100, 200, 100)).toBe(200);
    expect(pinchHeight(100, 0, 100)).toBe(100);
  });
});

describe("the scale readout: a round distance like a navigation's, its bar as long as it says", () => {
  it("picks the longest round distance whose bar fits", () => {
    expect(mapScale(0.25)).toMatchObject({ metres: 10, text: "10 m" }); // 40 px
    expect(mapScale(0.25).px).toBeCloseTo(40, 6);
    expect(mapScale(0.79)).toMatchObject({ metres: 20, text: "20 m" });
    expect(mapScale(0.03)).toMatchObject({ metres: 1, text: "1 m" });
    expect(mapScale(0.0185)).toMatchObject({ metres: 0.5, text: "50 cm" }); // (a closer map than the game allows: still a round scale)
    expect(mapScale(5)).toMatchObject({ metres: 200, text: "200 m" });
    expect(mapScale(30)).toMatchObject({ metres: 1000, text: "1 km" });
    for (const mpp of [0.02, 0.1, 0.33, 0.79, 2, 7]) expect(mapScale(mpp).px).toBeLessThanOrEqual(44);
    expect(mapScale(NaN).text).toBe("20 m"); // a bad input never throws (read as 1 m per px)
  });
  it("scaleText", () => {
    expect(scaleText(0.5)).toBe("50 cm");
    expect(scaleText(50)).toBe("50 m");
    expect(scaleText(1000)).toBe("1 km");
    expect(scaleText(1500)).toBe("1.5 km");
  });
});

describe("+ / − keep the player in view (owner review 2026-11-29: like a car navigation)", () => {
  it("zoomFollowCenter: the player when inside the map, else null (the screen's centre stays)", async () => {
    const { zoomFollowCenter } = await import("./overviewZoom");
    const b = { minX: -100, maxX: 100, minZ: -80, maxZ: 120 };
    expect(zoomFollowCenter(-20, 5, b)).toEqual({ x: -20, z: 5 });
    expect(zoomFollowCenter(-150, 5, b)).toBeNull();
    expect(zoomFollowCenter(0, 130, b)).toBeNull();
    expect(zoomFollowCenter(NaN, 0, b)).toBeNull();
  });
  it("glideCenter arrives with the height glide (same pace): the marker ends at the screen centre", async () => {
    const { glideCenter } = await import("./overviewZoom");
    let c = { x: 0, z: 0 };
    let h = 190;
    let done = false;
    for (let i = 0; i < 120 && !done; i++) {
      c = glideCenter(c.x, c.z, { x: -30, z: 12 }, 1 / 60);
      const g = glideHeight(h, 114, 1 / 60);
      h = g.height;
      done = g.done;
    }
    expect(done).toBe(true);
    expect(Math.hypot(c.x + 30, c.z - 12)).toBeLessThan(0.5); // within half a metre when the height lands (CameraRig then snaps it)
    const one = glideCenter(0, 0, { x: -30, z: 12 }, 1 / 60);
    expect(one.x).toBeLessThan(0);
    expect(one.x).toBeGreaterThan(-30);
  });
});
